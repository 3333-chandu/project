"""Watch Mode: turn a document's original text into a narrated, slide-based video.

Pipeline (see pipeline.py):
    plan slides (planner) -> extract figures (visuals) -> synthesize narration (tts)
    -> render slide frames (render) -> build audio timeline (audio)
    -> encode MP4 with MoviePy/FFmpeg + WebVTT captions (captions)
"""
