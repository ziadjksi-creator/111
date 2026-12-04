"""Generates synthetic PDFs for the reader e2e test (not shipped)."""
import sys
from reportlab.lib.pagesizes import A4, letter
from reportlab.pdfgen import canvas

def make(path, pages, odd_every=0, outline=False):
    c = canvas.Canvas(path, pagesize=A4)
    for i in range(1, pages + 1):
        size = letter if odd_every and i % odd_every == 0 else A4
        c.setPageSize(size)
        w, h = size
        if outline and i in (1, 10, 11, 150, 299):
            key = f"p{i}"
            c.bookmarkPage(key)
            c.addOutlineEntry(f"Chapter at page {i}", key, level=1 if i == 11 else 0)
        c.setFont("Helvetica-Bold", 28)
        c.drawString(60, h - 90, f"Page {i} of {pages}")
        c.setFont("Helvetica", 12)
        for k in range(40):
            c.drawString(60, h - 130 - k * 16, f"line {k:02d} " + "lorem ipsum dolor sit amet " * 3)
        c.setFillColorRGB(0.2, 0.4, 0.8)
        c.rect(60, 80, 200, 40, fill=1)
        c.setFillColorRGB(0, 0, 0)
        c.showPage()
    c.save()

out = sys.argv[1]
make(f"{out}/book300.pdf", 300, odd_every=7, outline=True)
make(f"{out}/book1000.pdf", 1000)
print("ok")
