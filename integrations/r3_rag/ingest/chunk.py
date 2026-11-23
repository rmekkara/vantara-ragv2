"""Section chunking of SOP and manual pages."""

import re

from contracts import ChunkBaseModel, DocumentMetadataBaseModel, SafetyClassEnum
from ingest.extract_pdf import PageText
from ingest.metadata import classify_safety

HEADING = re.compile(r"^\s*(\d+)\.\s+(\S.*)$")
MIN_SECTION_WORDS = 3


def split_sections(text: str) -> list[tuple[str, str]]:
    """Split page text on numbered headings such as ``3. Procedure``.

    The document control block before the first heading is dropped: its
    values live in the register metadata and would only add search noise.
    """
    sections: list[tuple[str, list[str]]] = [("Header", [])]  # dropped below
    for line in text.splitlines():
        match = HEADING.match(line)
        if match:
            sections.append((f"{match.group(1)}. {match.group(2).strip()}", []))
        elif line.strip():
            sections[-1][1].append(line.strip())
    return [
        (title, " ".join(lines)) for title, lines in sections[1:] if len(" ".join(lines).split()) >= MIN_SECTION_WORDS
    ]


def chunk_document(doc: DocumentMetadataBaseModel, pages: list[PageText]) -> list[ChunkBaseModel]:
    """Chunk a document by logical section, one chunk per section and page.

    The document title is prepended to every chunk so that retrieval can
    match on the machine and task even for short sections.
    """
    chunks: list[ChunkBaseModel] = []
    for page in pages:
        for index, (title, body) in enumerate(split_sections(page.text)):
            text = f"{doc.title}. {title}. {body}"
            chunks.append(
                ChunkBaseModel(
                    chunk_id=f"{doc.doc_id}-v{doc.version}-p{page.page}-s{index}",
                    text=text,
                    section=title,
                    page=page.page,
                    safety_class=classify_safety(f"{title} {body}"),
                    doc=doc.model_copy(update={"ocr_confidence": page.ocr_confidence}),
                )
            )
    # A confined-space SOP is restricted as a whole: its other sections would
    # otherwise read as usable guidance for a permit-only job.
    if any(chunk.safety_class == SafetyClassEnum.CONFINED_SPACE for chunk in chunks):
        for chunk in chunks:
            chunk.safety_class = SafetyClassEnum.CONFINED_SPACE
    return chunks
