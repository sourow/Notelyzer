"""Regenerate the bundled, authored equations using a Unicode TrueType font."""
import argparse
import json
from pathlib import Path
import fitz

def build(font):
    out = Path(__file__).parent
    pdf = fitz.open()
    steps = []
    pages = []
    for number, equations in enumerate([["3x + 5 = 17","3x = 17 − 5 = 12","x = 4"],
                                       ["2x − 3 = 9","2x = 9 + 3 = 12","x = 6"]], 1):
        page = pdf.new_page(width=520,height=530)
        ink = (.10,.16,.12)
        page.insert_text((40,47), "NOTELYZER     /     ALGEBRA",fontsize=10,color=(.2,.40,.29))
        page.insert_text((40,101), "Balancing an equation",fontname="tiro",fontsize=32,color=ink)
        page.insert_text((40,131), "Worked example  %02d" % number, fontsize=13,color=ink)
        for i, (equation, label) in enumerate(zip(equations,["Start with the equation","Apply the inverse operation","Divide to isolate x"]),1):
            y = 145 + i*90
            page.draw_line((40,y-70),(480,y-70),color=(.8,.83,.80),width=.6)
            page.insert_text((40,y-45),f"0{i}   {label}",fontsize=11,color=(.29,.36,.31))
            page.insert_text((60,y-8),equation,fontname="mathfont",fontfile=font,fontsize=24,color=ink)
            rect = page.search_for(equation)[0]
            steps.append(dict(page=number,stepId=f"p{number}-s{i}",excerpt=equation,
                              bounds=[rect.x0/520,rect.y0/530,rect.x1/520,rect.y1/530]))
        page.insert_text((40,495),f"FOUNDATIONS                                              ALGEBRA     /     {number}",fontsize=9)
        pages.append(dict(page=number,text=page.get_text(),has_text=True))
    pdf.subset_fonts()
    pdf.save(out/"algebra.pdf",garbage=4,deflate=True)
    (out/"pages.json").write_text(json.dumps(dict(document_id="sample-algebra",filename="Balancing an equation.pdf",
        doc_type="pdf",page_count=2,pages=pages,steps=steps),ensure_ascii=False),encoding="utf-8")

if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("font")
    build(parser.parse_args().font)

