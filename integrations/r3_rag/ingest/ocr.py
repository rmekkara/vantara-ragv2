"""OCR for scanned PDF pages."""

import io

import pymupdf
import pytesseract
from PIL import Image

from config import OCR_DPI


def ocr_page(page: pymupdf.Page) -> tuple[str, float]:
    """Run Tesseract on one rendered page.

    Args:
        page: The PDF page to read.

    Returns:
        The recognised text and the mean word confidence (0 to 100).
    """
    image = Image.open(io.BytesIO(page.get_pixmap(dpi=OCR_DPI).tobytes("png")))
    data = pytesseract.image_to_data(image, output_type=pytesseract.Output.DICT)
    scores = [
        float(conf) for conf, word in zip(data["conf"], data["text"], strict=True) if word.strip() and float(conf) >= 0
    ]
    mean_conf = sum(scores) / len(scores) if scores else 0.0
    return pytesseract.image_to_string(image), round(mean_conf, 1)
