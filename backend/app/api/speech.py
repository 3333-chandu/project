"""Live speech for Listen mode, using the natural voice on the server."""

from fastapi import APIRouter, HTTPException, Response, status

from app.api.deps import NaturalVoicesDep, SettingsDep
from app.schemas import ErrorResponse, SpeechRequest, TTSVoice
from app.voice.engine import VoiceError

router = APIRouter(prefix="/api/tts", tags=["speech"])


def _enabled(settings) -> bool:
    return settings.tts_engine in ("auto", "natural")


@router.get("/listen-voices", response_model=list[TTSVoice])
def listen_voices(settings: SettingsDep, natural: NaturalVoicesDep) -> list[TTSVoice]:
    """Natural voices quick enough to speak live. Empty if they are not installed."""
    if not _enabled(settings):
        return []
    return [TTSVoice(id=v.id, name=f"Natural {v.name}", languages=[v.language]) for v in natural.voices("listen")]


@router.post(
    "/speech",
    responses={200: {"content": {"audio/wav": {}}}, 404: {"model": ErrorResponse}, 503: {"model": ErrorResponse}},
)
def speech(body: SpeechRequest, settings: SettingsDep, natural: NaturalVoicesDep) -> Response:
    """Speak one short passage. Returns a WAV file."""
    voice = natural.find(body.voice) if _enabled(settings) else None
    if voice is None or voice.model != "listen":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That voice is not available.")
    try:
        data = natural.speak_wav(body.text, voice)
    except VoiceError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc
    return Response(data, media_type="audio/wav", headers={"Cache-Control": "no-store"})
