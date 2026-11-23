"""Text extraction from digital PDFs with an OCR fallback for scans."""

import logging
from dataclasses import dataclass
from pathlib import Path

import pymupdf

from config import MIN_DIGITAL_WORDS
from ingest.ocr import ocr_page

LOGGER = logging.getLogger(__name__)


@dataclass
class PageText:
    """Text of one PDF page. ``ocr_confidence`` is None for digital pages."""

    page: int
    text: str
    ocr_confidence: float | None


def extract_pages(path: Path) -> list[PageText]:
    """Read every page, using OCR when a page has no text layer.

    Args:
        path: PDF file to read.

    Returns:
        One ``PageText`` per page, numbered from 1.
    """
    pages: list[PageText] = []
    with pymupdf.open(path) as pdf:
        for number, page in enumerate(pdf, start=1):
            text = page.get_text()
            if len(text.split()) >= MIN_DIGITAL_WORDS:
                pages.append(PageText(number, text, None))
                continue
            LOGGER.info("OCR needed for %s page %d", path.name, number)
            text, confidence = ocr_page(page)
            pages.append(PageText(number, text, confidence))
    return pages
