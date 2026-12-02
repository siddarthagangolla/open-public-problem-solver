import React, { useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import exifr from "exifr";
import { createReport, analyzePhoto } from "../api";
import MapView from "../components/MapView";

const CATEGORIES = ["Pothole", "Waterlogging", "Broken Road", "Streetlight", "Garbage", "Drain Overflow", "Other"];

function ReportForm() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [locating, setLocating] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(null);
  const [ai, setAi] = useState(null);
  const [locSource, setLocSource] = useState("");
  const [focusPoint, setFocusPoint] = useState(null);
  const [cameraOn, setCameraOn] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const captureInputRef = useRef(null);

  const [form, setForm] = useState({
    title: "", description: "", category: "Pothole",
    latitude: 17.9784, longitude: 79.5941,
    address: "", is_anonymous: false,
    reporter_name: "", reporter_email: "",
  });

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setForm((prev) => ({ ...prev, [name]: type === "checkbox" ? checked : value }));
  };

  const handleLocationSelect = (lat, lng) => {
    setForm((prev) => ({ ...prev, latitude: lat, longitude: lng }));
    setLocSource("Pinned manually");
  };

  // ---------- Location detection ----------
  const reverseGeocode = async (lat, lng) => {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18`
      );
      const data = await res.json();
      return data.display_name || "";
    } catch {
      return "";
    }
  };

  const detectLocation = async (file) => {
    setLocating(true);
    let coords = null;
    try {
      const gps = await exifr.gps(file);
      if (gps && gps.latitude && gps.longitude) {
        coords = { lat: gps.latitude, lng: gps.longitude, src: "GPS saved in the photo" };
      }
    } catch (e) { /* no EXIF GPS */ }

    if (!coords && navigator.geolocation) {
      coords = await new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, src: "Your device GPS" }),
          () => resolve(null),
          { enableHighAccuracy: true, timeout: 10000 }
        );
      });
    }

    if (coords) {
      const address = await reverseGeocode(coords.lat, coords.lng);
      setForm((prev) => ({
        ...prev,
        latitude: coords.lat,
        longitude: coords.lng,
        address: address || prev.address,
      }));
      setFocusPoint({ lat: coords.lat, lng: coords.lng });
      setLocSource(coords.src);
      toast.success("📍 Location detected from " + coords.src.toLowerCase());
    } else {
      toast.info("Could not detect location. Please pin it on the map.");
    }
    setLocating(false);
  };

  // ---------- AI analysis ----------
  const analyzeWithAI = async (file) => {
    setAnalyzing(true);
    setAi(null);
    try {
      const fd = new FormData();
      fd.append("photo", file);
      const res = await analyzePhoto(fd);
      const a = res.data.analysis;
      if (a.ok) {
        setAi(a);
        setForm((prev) => ({
          ...prev,
          category: a.category || prev.category,
          title: a.title || prev.title,
          description: a.description || prev.description,
          address: prev.address || a.location_hint || "",
        }));
        toast.success(`🤖 Detected ${a.category} (${a.confidence}% sure)`);
      } else {
        setAi({ ok: false, error: a.error });
        toast.error("AI failed: " + (a.error || "unknown error"));
      }
    } catch (err) {
      setAi({ ok: false, error: "Could not reach the server. Wait a minute and try again." });
      toast.error("Could not reach the server. It may be waking up, try again.");
    } finally {
      setAnalyzing(false);
    }
  };

  const handlePhoto = async (file) => {
    if (!file) return;
    setPhoto(file);
    setPhotoPreview(URL.createObjectURL(file));
    await Promise.all([analyzeWithAI(file), detectLocation(file)]);
  };

  // ---------- Camera ----------
  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setCameraOn(true);
      setTimeout(() => { if (videoRef.current) videoRef.current.srcObject = stream; }, 100);
    } catch (err) {
      toast.info("Live camera is blocked. Opening the phone camera / file picker instead.");
      if (captureInputRef.current) captureInputRef.current.click();
    }
  };

  const stopCamera = () => {
    if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    setCameraOn(false);
  };

  const capturePhoto = () => {
    const video = videoRef.current;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);
    canvas.toBlob(async (blob) => {
      const file = new File([blob], "capture.jpg", { type: "image/jpeg" });
      stopCamera();
      await handlePhoto(file);
    }, "image/jpeg", 0.9);
  };

  const clearPhoto = () => {
    setPhoto(null); setPhotoPreview(null); setAi(null); setLocSource("");
  };

  // ---------- Submit ----------
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!photo) { toast.error("Please take or upload a photo of the problem!"); return; }
    if (!form.title || !form.description) { toast.error("Please fill in the title and description!"); return; }
    setLoading(true);
    try {
      const fd = new FormData();
      Object.keys(form).forEach((k) => fd.append(k, form[k]));
      fd.append("photo", photo);
      if (ai && ai.ok) {
        fd.append("ai_detected_category", ai.category || "");
        fd.append("ai_confidence", ai.confidence || 0);
        fd.append(
          "ai_description",
          `${ai.description || ""} | AI authenticity: ${ai.authenticity || 0}% (${ai.is_genuine ? "looks real" : "looks doubtful"})`
        );
      }
      const res = await createReport(fd);
      toast.success(`✅ Report submitted! Ticket: ${res.data.ticket_id}`);
      setTimeout(() => navigate("/track"), 2000);
    } catch (err) {
      toast.error("Failed to submit. Please try again!");
    } finally {
      setLoading(false);
    }
  };

  const sevColor = { Critical: "#dc2626", High: "#f97316", Medium: "#f59e0b", Low: "#16a34a" };

  return (
    <div className="form-container">
      <h2>📸 Report a Problem</h2>
      <p style={{ color: "#64748b", marginBottom: "1.5rem" }}>
        Take a photo. AI will detect the problem, check if it looks real, find the location and fill the form.
        You can edit everything before submitting.
      </p>

      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label>📷 Photo of the problem * (required)</label>

          <input ref={captureInputRef} type="file" accept="image/*" capture="environment"
            style={{ display: "none" }} onChange={(e) => handlePhoto(e.target.files[0])} />

          {!cameraOn && !photoPreview && (
            <div style={{ display: "flex", gap: "1rem", marginBottom: "1rem", flexWrap: "wrap" }}>
              <button type="button" onClick={startCamera}
                style={{ flex: 1, minWidth: "150px", padding: "1.2rem", border: "2px dashed #0891B2",
                  borderRadius: "12px", background: "#EFF8FB", cursor: "pointer",
                  fontSize: "1rem", fontWeight: "600", color: "#0891B2" }}>
                📷 Take Photo
              </button>
              <label style={{ flex: 1, minWidth: "150px", padding: "1.2rem", border: "2px dashed #F97316",
                borderRadius: "12px", background: "#FFF7ED", cursor: "pointer", fontSize: "1rem",
                fontWeight: "600", color: "#F97316", textAlign: "center",
                display: "flex", alignItems: "center", justifyContent: "center" }}>
                📁 Upload Photo
                <input type="file" accept="image/*" style={{ display: "none" }}
                  onChange={(e) => handlePhoto(e.target.files[0])} />
              </label>
            </div>
          )}

          {cameraOn && (
            <div style={{ marginBottom: "1rem" }}>
              <video ref={videoRef} autoPlay playsInline
                style={{ width: "100%", borderRadius: "12px", maxHeight: "320px", objectFit: "cover" }} />
              <div style={{ display: "flex", gap: "1rem", marginTop: "0.5rem" }}>
                <button type="button" onClick={capturePhoto} className="btn-primary" style={{ flex: 1 }}>
                  📸 Capture
                </button>
                <button type="button" onClick={stopCamera}
                  style={{ flex: 1, padding: "0.8rem", background: "#fee2e2", border: "none",
                    borderRadius: "8px", color: "#dc2626", fontWeight: "700", cursor: "pointer" }}>
                  ✕ Cancel
                </button>
              </div>
            </div>
          )}

          {photoPreview && (
            <div style={{ position: "relative", marginBottom: "1rem" }}>
              <img src={photoPreview} alt="Preview"
                style={{ width: "100%", borderRadius: "12px", maxHeight: "320px",
                  objectFit: "cover", border: "2px solid #e2e8f0" }} />
              <button type="button" onClick={clearPhoto}
                style={{ position: "absolute", top: "8px", right: "8px", background: "#dc2626",
                  color: "white", border: "none", borderRadius: "50%", width: "30px", height: "30px",
                  cursor: "pointer", fontWeight: "700" }}>✕</button>
            </div>
          )}

          {analyzing && (
            <div style={{ background: "#EFF8FB", border: "2px solid #0891B2", borderRadius: "12px",
              padding: "1rem", marginBottom: "1rem", textAlign: "center" }}>
              🤖 <strong style={{ color: "#0891B2" }}>AI is analysing your photo...</strong>
            </div>
          )}

          {locating && (
            <div style={{ background: "#FFF7ED", border: "2px solid #F97316", borderRadius: "12px",
              padding: "0.8rem", marginBottom: "1rem", textAlign: "center", color: "#C2410C" }}>
              📍 Detecting location... (allow location access if asked)
            </div>
          )}

          {ai && ai.ok && !analyzing && (
            <div style={{ background: "#f0fdf4", border: "2px solid #16a34a", borderRadius: "12px",
              padding: "1rem", marginBottom: "1rem" }}>
              <strong style={{ color: "#16a34a" }}>🤖 AI Analysis Complete</strong>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem",
                marginTop: "0.6rem", fontSize: "0.9rem" }}>
                <div><strong>Problem:</strong> {ai.category}</div>
                <div><strong>Confidence:</strong> {ai.confidence}%</div>
                <div><strong>Severity:</strong>{" "}
                  <span style={{ color: sevColor[ai.severity] || "#64748b", fontWeight: 700 }}>{ai.severity}</span>
                </div>
                <div><strong>Real or fake:</strong>{" "}
                  <span style={{ color: ai.is_genuine ? "#16a34a" : "#dc2626", fontWeight: 700 }}>
                    {ai.is_genuine ? "Looks real" : "Looks doubtful"} ({ai.authenticity}%)
                  </span>
                </div>
              </div>
              {!ai.is_genuine && (
                <p style={{ color: "#dc2626", fontSize: "0.85rem", marginTop: "0.5rem" }}>
                  ⚠️ This photo may not show a real civic problem. Please use a fresh photo taken at the spot.
                </p>
              )}
              <p style={{ color: "#64748b", fontSize: "0.82rem", marginTop: "0.5rem" }}>
                ✅ The form below was filled by AI. You can edit any field.
              </p>
            </div>
          )}

          {ai && !ai.ok && !analyzing && (
            <div style={{ background: "#fef2f2", border: "2px solid #dc2626", borderRadius: "12px",
              padding: "1rem", marginBottom: "1rem" }}>
              <strong style={{ color: "#dc2626" }}>⚠️ AI could not analyse this photo</strong>
              <p style={{ color: "#64748b", fontSize: "0.85rem", marginTop: "0.4rem" }}>
                {ai.error}
              </p>
              <button type="button" onClick={() => analyzeWithAI(photo)}
                style={{ marginTop: "0.5rem", padding: "0.4rem 1rem", borderRadius: "8px",
                  border: "none", background: "#0d1f3c", color: "white", fontWeight: 700, cursor: "pointer" }}>
                🔄 Try again
              </button>
              <span style={{ marginLeft: "0.6rem", fontSize: "0.82rem", color: "#64748b" }}>
                or fill the form manually
              </span>
            </div>
          )}
        </div>

        <div className="form-group">
          <label>Problem Title *</label>
          <input name="title" value={form.title} onChange={handleChange}
            placeholder="e.g. Deep pothole on Somidi Road" required />
        </div>

        <div className="form-group">
          <label>Category *</label>
          <select name="category" value={form.category} onChange={handleChange}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        <div className="form-group">
          <label>Description *</label>
          <textarea name="description" value={form.description} onChange={handleChange}
            placeholder="Describe the problem..." required />
        </div>

        <div className="form-group">
          <label>📍 Location (auto-detected, click the map to change)</label>
          <MapView onLocationSelect={handleLocationSelect}
            selectedLat={form.latitude} selectedLng={form.longitude} focusPoint={focusPoint} />
          <small style={{ color: "#64748b" }}>
            {form.latitude.toFixed(5)}, {form.longitude.toFixed(5)}
            {locSource && ` — source: ${locSource}`}
          </small>
        </div>

        <div className="form-group">
          <label>Address / Landmark</label>
          <input name="address" value={form.address} onChange={handleChange}
            placeholder="Auto-filled from your location, you can edit it" />
        </div>

        <div className="form-group">
          <label>
            <input type="checkbox" name="is_anonymous" checked={form.is_anonymous}
              onChange={handleChange} style={{ width: "auto", marginRight: "0.5rem" }} />
            Report Anonymously
          </label>
        </div>

        {!form.is_anonymous && (
          <>
            <div className="form-group">
              <label>Your Name</label>
              <input name="reporter_name" value={form.reporter_name}
                onChange={handleChange} placeholder="Your full name" />
            </div>
            <div className="form-group">
              <label>Your Email (to track and receive rewards)</label>
              <input type="email" name="reporter_email" value={form.reporter_email}
                onChange={handleChange} placeholder="your@email.com" />
            </div>
          </>
        )}

        <button type="submit" className="btn-primary" disabled={loading || analyzing}
          style={{ width: "100%", padding: "1rem", fontSize: "1.05rem" }}>
          {loading ? "Submitting... ⏳" : analyzing ? "AI analysing... 🤖" : "Submit Report 🚀"}
        </button>
      </form>
    </div>
  );
}

export default ReportForm;