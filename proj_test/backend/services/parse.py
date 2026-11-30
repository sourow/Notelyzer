import io
import warnings
from fastapi import HTTPException
import fitz
from PIL import Image

def inspect_document(data):
    if data.startswith(b"%PDF-"):
        try:
            with fitz.open(stream=data, filetype="pdf") as pdf:
                if pdf.needs_pass or pdf.is_encrypted or pdf.is_repaired or not pdf.page_count:
                    raise ValueError()
                texts = [page.get_text() for page in pdf]
        except Exception:
            raise HTTPException(400, "Unreadable or encrypted PDF")
        ext = "pdf"
    else:
        ext = ("jpg" if data.startswith(b"\xff\xd8\xff") else
               "png" if data.startswith(b"\x89PNG\r\n\x1a\n") else
               "webp" if data[:4] == b"RIFF" and data[8:12] == b"WEBP" else None)
        if not ext:
            raise HTTPException(415, "Choose a PDF, JPEG, PNG or WebP.")
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                with Image.open(io.BytesIO(data)) as img:
                    if img.width * img.height > 16_000_000:
                        raise HTTPException(413, "Image exceeds 16 million pixels")
                    img.verify()
                with Image.open(io.BytesIO(data)) as img:
                    img.load()
        except (Image.DecompressionBombWarning, Image.DecompressionBombError):
            raise HTTPException(413, "Image exceeds 16 million pixels")
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(400, "Unreadable image")
        texts = [""]
    return ext, [dict(page=i, text=t, has_text=bool(t.strip())) for i,t in enumerate(texts,1)]

