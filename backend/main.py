from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Header
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import List, Optional
import shutil
import os
import fitz
import re
import httpx                  # pip install httpx

app = FastAPI()

_origins_env = os.getenv("ALLOWED_ORIGINS", "*").strip()
ALLOWED_ORIGINS = ["*"] if _origins_env == "*" else [o.strip() for o in _origins_env.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=ALLOWED_ORIGINS != ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_FOLDER = "uploads"
TEXT_FOLDER   = "text_files"
os.makedirs(UPLOAD_FOLDER, exist_ok=True)
os.makedirs(TEXT_FOLDER,   exist_ok=True)


def _client_dir(base_folder: str, client_id: Optional[str]) -> str:
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", client_id or "")[:64] or "default"
    path = os.path.join(base_folder, safe_id)
    os.makedirs(path, exist_ok=True)
    return path

# ── Put your Anthropic API key here ──────────────────────────────
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY", "")
# ─────────────────────────────────────────────────────────────────


# ==============================
# Home
# ==============================
@app.get("/")
def home():
    return {"message": "Study Planner Backend Running 🚀"}


# ==============================
# Extract text from PDF
# ==============================
def extract_text_from_pdf(pdf_path):
    text = ""
    doc  = fitz.open(pdf_path)
    for page in doc:
        text += page.get_text()
    doc.close()
    return text


# ==============================
# Intelligent syllabus → N study units (default 36)
# ==============================
TARGET_PARTS = 36

def clean_topic_split(text, target_parts=TARGET_PARTS):
    parts   = max(1, min(365, int(target_parts or TARGET_PARTS)))
    lines   = text.split("\n")
    chapters = []
    current  = None

    for raw in lines:
        line = raw.strip()
        if len(line) < 3:
            continue

        is_heading = (
            line.isupper()
            or bool(re.match(r'^(chapter|unit|section|module|part)\b', line, re.I))
            or bool(re.match(r'^(\d+[\.\)]\s+)[A-Z]', line))
        )

        if is_heading:
            current = {"heading": line, "items": []}
            chapters.append(current)
        else:
            if current is None:
                current = {"heading": "General", "items": []}
                chapters.append(current)
            current["items"].append(line)

    if not chapters:
        items    = [l.strip() for l in lines if len(l.strip()) > 3]
        chapters = [{"heading": "Syllabus", "items": items}]

    raw_units = []
    for ch in chapters:
        heading = ch["heading"]
        items   = ch["items"]
        if not items:
            raw_units.append(heading)
        else:
            for item in items:
                raw_units.append(f"{heading} - {item}")

    total       = len(raw_units)
    study_units = []

    if total == 0:
        study_units = [f"Study Session {i + 1}" for i in range(parts)]

    elif total > parts:
        bucket_size = total / parts
        for i in range(parts):
            start = int(round(i * bucket_size))
            end   = int(round((i + 1) * bucket_size))
            batch = raw_units[start:end]
            if not batch:
                batch = [raw_units[min(start, total - 1)]]
            if len(batch) == 1:
                study_units.append(batch[0])
            else:
                extra  = len(batch) - 1
                plural = "s" if extra > 1 else ""
                study_units.append(f"{batch[0]}  (+{extra} more subtopic{plural})")

    else:
        study_units = list(raw_units)
        gap = parts - total
        if gap > 0 and total > 0:
            step      = total / (gap + 1)
            positions = sorted(
                [int(round((i + 1) * step)) for i in range(gap)],
                reverse=True
            )
            rev_label = gap
            for pos in positions:
                study_units.insert(
                    min(pos, len(study_units)),
                    f"Revision & Practice - Session {rev_label}"
                )
                rev_label -= 1

    study_units = study_units[:parts]
    extra = 1
    while len(study_units) < parts:
        study_units.append(f"Revision & Practice - Extra {extra}")
        extra += 1

    return {"Syllabus": study_units}


# ==============================
# Upload + Process
# ==============================
@app.post("/upload")
async def upload_file(
    file: UploadFile = File(...),
    target_parts: int = Form(default=TARGET_PARTS),
    x_client_id: Optional[str] = Header(default=None, alias="X-Client-Id"),
):
    safe_name = os.path.basename(file.filename or "")
    if not safe_name.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are supported.")

    upload_dir = _client_dir(UPLOAD_FOLDER, x_client_id)
    text_dir   = _client_dir(TEXT_FOLDER, x_client_id)

    file_path = os.path.join(upload_dir, safe_name)

    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    extracted_text = extract_text_from_pdf(file_path)

    txt_filename = os.path.splitext(safe_name)[0] + ".txt"
    txt_path     = os.path.join(text_dir, txt_filename)
    with open(txt_path, "w", encoding="utf-8") as f:
        f.write(extracted_text)

    topics = clean_topic_split(extracted_text, target_parts)

    return {
        "filename":          safe_name,
        "saved_text_file":   txt_filename,
        "structured_topics": topics
    }


# ==============================
# Chat proxy  →  /chat
# Receives messages from the frontend and forwards them to
# the Anthropic API on the server side, avoiding browser CORS.
# ==============================
class ChatMessage(BaseModel):
    role:    str   # "user" | "assistant"
    content: str

class ChatRequest(BaseModel):
    system:   str
    messages: List[ChatMessage]

@app.post("/chat")
async def chat(req: ChatRequest):
    if not ANTHROPIC_API_KEY or "REPLACE_WITH_YOUR_KEY" in ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=500,
            detail="Anthropic API key not configured. Open main.py and set ANTHROPIC_API_KEY."
        )

    payload = {
        "model":      "claude-opus-4-5",
        "max_tokens": 1000,
        "system":     req.system,
        "messages":   [{"role": m.role, "content": m.content} for m in req.messages],
    }

    async with httpx.AsyncClient(timeout=60) as client:
        response = await client.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key":         ANTHROPIC_API_KEY,
                "anthropic-version": "2023-06-01",
                "content-type":      "application/json",
            },
            json=payload,
        )

    if response.status_code != 200:
        raise HTTPException(
            status_code=response.status_code,
            detail=f"Anthropic API error: {response.text}"
        )

    data  = response.json()
    reply = "".join(block.get("text", "") for block in data.get("content", []))
    return {"reply": reply}


# ==============================
# Clear History  →  DELETE /history
# Permanently deletes all files from uploads/ and text_files/.
# ==============================
def _clear_folder(folder: str) -> int:
    deleted = 0
    if not os.path.isdir(folder):
        return deleted
    for name in os.listdir(folder):
        path = os.path.join(folder, name)
        if os.path.isfile(path) or os.path.islink(path):
            os.remove(path)
            deleted += 1
        elif os.path.isdir(path):
            shutil.rmtree(path)
            deleted += 1
    return deleted


@app.delete("/history")
def clear_history(x_client_id: Optional[str] = Header(default=None, alias="X-Client-Id")):
    deleted_uploads = _clear_folder(_client_dir(UPLOAD_FOLDER, x_client_id))
    deleted_text_files = _clear_folder(_client_dir(TEXT_FOLDER, x_client_id))
    return {
        "deleted_uploads": deleted_uploads,
        "deleted_text_files": deleted_text_files,
        "message": "All uploaded files and generated text files deleted permanently.",
    }
