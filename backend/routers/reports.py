from fastapi import APIRouter, HTTPException, UploadFile, File, Form
from database import get_db
from datetime import datetime
import uuid, os, io, json, base64
import httpx
from PIL import Image

router = APIRouter()

CATEGORIES = ["Pothole", "Waterlogging", "Broken Road", "Streetlight",
              "Garbage", "Drain Overflow", "Other"]

# Tries GEMINI_MODEL first (if you set it on Render), then these.
MODELS = [m for m in [os.getenv("GEMINI_MODEL"), "gemini-2.5-flash", "gemini-2.5-flash-lite"] if m]

PROMPT = """You are a civic problem detection AI for an Indian public problem reporting app.
Look at this photo and respond with ONLY a JSON object, no other text:
{
  "is_civic_problem": true,
  "is_genuine": true,
  "authenticity": 90,
  "category": "Pothole",
  "confidence": 92,
  "title": "Deep pothole filled with rainwater",
  "description": "Two or three sentences describing exactly what is visible and why it is dangerous.",
  "severity": "High",
  "location_hint": "Any visible landmark, road sign or shop name, or empty string"
}
Rules:
- category must be one of: Pothole, Waterlogging, Broken Road, Streetlight, Garbage, Drain Overflow, Other
- confidence (0-100) is how sure you are about the category
- is_genuine is false if the image looks like a screenshot, stock photo, edited image, or unrelated to a civic problem
- authenticity (0-100) is how likely it is that this is a real photo of a real civic problem
- severity must be one of: Low, Medium, High, Critical"""


def prepare_image(image_bytes: bytes) -> str:
    img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    img.thumbnail((1568, 1568))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return base64.b64encode(buf.getvalue()).decode("utf-8")


def generate_ticket_id():
    now = datetime.now()
    return f"OPPS-{now.strftime('%Y%m%d')}-{str(uuid.uuid4())[:6].upper()}"


async def analyze_image_with_ai(image_bytes: bytes) -> dict:
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        return {"ok": False, "error": "GEMINI_API_KEY is not set on the server"}
    try:
        image_b64 = prepare_image(image_bytes)
    except Exception as e:
        return {"ok": False, "error": f"Could not read the image: {e}"}

    payload = {
        "contents": [{
            "parts": [
                {"inline_data": {"mime_type": "image/jpeg", "data": image_b64}},
                {"text": PROMPT},
            ]
        }],
        "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
    }

    last_error = ""
    async with httpx.AsyncClient(timeout=60) as client:
        for model in MODELS:
            try:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
                resp = await client.post(url, json=payload, headers={"x-goog-api-key": api_key})
                if resp.status_code != 200:
                    last_error = f"{model}: HTTP {resp.status_code} {resp.text[:200]}"
                    print("AI analysis error:", last_error)
                    continue
                text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
                data = json.loads(text[text.find("{"): text.rfind("}") + 1])
                category = data.get("category", "Other")
                if category not in CATEGORIES:
                    category = "Other"
                return {
                    "ok": True,
                    "model": model,
                    "is_civic_problem": bool(data.get("is_civic_problem", True)),
                    "is_genuine": bool(data.get("is_genuine", True)),
                    "authenticity": float(data.get("authenticity", 0)),
                    "category": category,
                    "confidence": float(data.get("confidence", 0)),
                    "title": data.get("title", ""),
                    "description": data.get("description", ""),
                    "severity": data.get("severity", "Medium"),
                    "location_hint": data.get("location_hint", ""),
                }
            except Exception as e:
                last_error = f"{model}: {type(e).__name__}: {str(e)[:200]}"
                print("AI analysis error:", last_error)
    return {"ok": False, "error": last_error or "AI returned no result"}


@router.post("/analyze-photo")
async def analyze_photo(photo: UploadFile = File(...)):
    try:
        photo_bytes = await photo.read()
        result = await analyze_image_with_ai(photo_bytes)
        return {"success": True, "analysis": result}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/")
def get_all_reports():
    try:
        db = get_db()
        response = db.table("reports").select("*").order("created_at", desc=True).execute()
        return {"success": True, "data": response.data}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/by-email/{email}")
def get_reports_by_email(email: str):
    try:
        db = get_db()
        reports = db.table("reports").select("*").eq("reporter_email", email).order("created_at", desc=True).execute()
        rewards = db.table("rewards").select("*").eq("reporter_email", email).execute()
        total_points = sum(r.get("points", 0) for r in rewards.data)
        return {"success": True, "data": reports.data, "rewards": rewards.data, "total_points": total_points}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/status/{status}")
def get_reports_by_status(status: str):
    try:
        db = get_db()
        response = db.table("reports").select("*").eq("status", status).order("created_at", desc=True).execute()
        return {"success": True, "data": response.data}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/category/{category}")
def get_reports_by_category(category: str):
    try:
        db = get_db()
        response = db.table("reports").select("*").eq("category", category).order("created_at", desc=True).execute()
        return {"success": True, "data": response.data}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/{ticket_id}")
def get_report_by_ticket(ticket_id: str):
    try:
        db = get_db()
        response = db.table("reports").select("*").eq("ticket_id", ticket_id).execute()
        if not response.data:
            raise HTTPException(status_code=404, detail="Report not found")
        report = response.data[0]
        rewards = db.table("rewards").select("*").eq("report_id", report["id"]).execute()
        return {"success": True, "data": report, "rewards": rewards.data}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/")
async def create_report(
    title: str = Form(...),
    description: str = Form(...),
    category: str = Form(...),
    latitude: float = Form(...),
    longitude: float = Form(...),
    address: str = Form(""),
    is_anonymous: bool = Form(False),
    reporter_name: str = Form(""),
    reporter_email: str = Form(""),
    ai_detected_category: str = Form(""),
    ai_confidence: float = Form(0),
    ai_description: str = Form(""),
    photo: UploadFile = File(None),
):
    try:
        db = get_db()
        ticket_id = generate_ticket_id()
        photo_url = None

        if photo and photo.filename:
            try:
                photo_bytes = await photo.read()
                file_ext = photo.filename.split(".")[-1]
                file_name = f"{ticket_id}.{file_ext}"
                db.storage.from_("report-photos").upload(
                    file_name, photo_bytes, {"content-type": photo.content_type})
                photo_url = f"{os.getenv('SUPABASE_URL')}/storage/v1/object/public/report-photos/{file_name}"
            except Exception as photo_error:
                print(f"Photo upload error: {photo_error}")

        report_data = {
            "ticket_id": ticket_id,
            "title": title,
            "description": description,
            "category": category,
            "latitude": latitude,
            "longitude": longitude,
            "address": address,
            "is_anonymous": is_anonymous,
            "reporter_name": "" if is_anonymous else reporter_name,
            "reporter_email": "" if is_anonymous else reporter_email,
            "photo_url": photo_url,
            "status": "Pending",
            "confirm_count": 0,
            "fake_count": 0,
            "ai_detected_category": ai_detected_category,
            "ai_confidence": ai_confidence,
            "ai_description": ai_description,
        }
        response = db.table("reports").insert(report_data).execute()
        return {"success": True, "message": "Report submitted successfully!",
                "ticket_id": ticket_id, "data": response.data[0]}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))