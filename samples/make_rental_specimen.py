from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.enums import TA_JUSTIFY, TA_CENTER
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from reportlab.lib import colors

OUT = "/workspace/repo/samples/rental_specimen.pdf"

ss = getSampleStyleSheet()
body = ParagraphStyle("body", parent=ss["BodyText"], fontName="Times-Roman", fontSize=10.5, leading=14.5,
                      alignment=TA_JUSTIFY, spaceAfter=6)
clause = ParagraphStyle("clause", parent=body, leftIndent=14, firstLineIndent=-14, spaceAfter=7)
title = ParagraphStyle("title", parent=ss["Title"], fontName="Times-Bold", fontSize=15, alignment=TA_CENTER, spaceAfter=4)
sub = ParagraphStyle("sub", parent=body, fontName="Times-Italic", fontSize=9.5, alignment=TA_CENTER, spaceAfter=14,
                     textColor=colors.HexColor("#444444"))
h = ParagraphStyle("h", parent=body, fontName="Times-Bold", fontSize=11, spaceBefore=8, spaceAfter=6)
small = ParagraphStyle("small", parent=body, fontName="Times-Roman", fontSize=9, leading=12.5)

def banner(canvas, doc):
    canvas.saveState()
    canvas.setFont("Times-Italic", 8)
    canvas.setFillColor(colors.HexColor("#666666"))
    canvas.drawString(20 * mm, A4[1] - 12 * mm,
                      "SPECIMEN - illustrative rental agreement prepared for a software demonstration. Not a real agreement.")
    canvas.drawRightString(A4[0] - 20 * mm, 12 * mm, "Page %d of 4" % doc.page)
    canvas.restoreState()

story = []
story.append(Paragraph("RESIDENTIAL RENTAL AGREEMENT", title))
story.append(Paragraph("Specimen document. All names, addresses, amounts and dates below are fictitious and are "
                       "printed to demonstrate a document reader.", sub))

story.append(Paragraph(
    "This agreement is made at Hyderabad on this 18th day of April, 2026, between "
    "<b>Ramesh Kumar Rao</b>, aged 54 years, residing at 12-2-417/A, Gudimalkapur, Mehdipatnam, Hyderabad, "
    "Telangana 500028, hereinafter referred to as the <b>LESSOR</b> of the one part, AND "
    "<b>Priya Sharma</b>, aged 31 years, residing at Flat 502, Sai Residency, Kondapur, Hyderabad, "
    "Telangana 500084, hereinafter referred to as the <b>LESSEE</b> of the other part.", body))

story.append(Paragraph(
    "WHEREAS the Lessor is the lawful owner of Flat No. 304, Sai Residency, Plot No. 27, Gachibowli Main Road, "
    "Kondapur, Hyderabad, Telangana 500084, a two-bedroom apartment with two bathrooms, one covered car park and "
    "a built-up area of 1,150 square feet (hereinafter referred to as the <b>said premises</b>);", body))

story.append(Paragraph(
    "AND WHEREAS at the request of the Lessee, the Lessor has agreed to let the said premises to the Lessee for a "
    "term of eleven months commencing from 1 May 2026 on the terms and conditions recorded below.", body))

story.append(Paragraph("NOW THIS AGREEMENT WITNESSETH AND IT IS HEREBY AGREED BY AND BETWEEN THE PARTIES AS UNDER:", h))

items = [
    ("1.", "The Lessor hereby grants to the Lessee the right to enter into and use the said premises together with "
            "the fixtures and fittings listed in Annexure 1, and the Lessee shall be entitled to peacefully possess "
            "and enjoy the said premises."),
    ("2.", "This lease shall remain in force for a period of eleven months from 1 May 2026 and shall end on "
            "31 March 2027 unless cancelled earlier under any provision of this agreement. The lease may be renewed "
            "for a further term by mutual written consent, at a rent increased by 8 per cent over the rent then payable."),
    ("3.", "The Lessee shall pay to the Lessor a monthly rent of Rs. 28,000 (Rupees Twenty Eight Thousand only), "
            "payable in advance on or before the 5th day of every English calendar month. The rent for the first "
            "month has been paid on the date of this agreement and the Lessor acknowledges its receipt."),
    ("4.", "The Lessee has paid to the Lessor a sum of Rs. 84,000 (Rupees Eighty Four Thousand only) as an interest "
            "free security deposit, being three months' rent. The deposit shall be refunded to the Lessee within "
            "30 days of the Lessee vacating the said premises and returning the keys, after deducting arrears of "
            "rent, unpaid electricity and water charges, and the cost of repairing damage caused by the Lessee "
            "beyond normal wear and tear."),
    ("5.", "Either party may terminate this lease by giving the other two months' written notice. If the Lessee "
            "vacates the said premises without giving the full two months' notice, the Lessee shall pay the Lessor "
            "a sum equal to two months' rent, namely Rs. 56,000, in lieu of notice, in addition to the rent due "
            "up to the date of vacating."),
    ("6.", "There shall be a lock-in period of six months from 1 May 2026. If the Lessee vacates the said premises "
            "before 31 October 2026 for any reason other than the Lessor's default, the Lessee shall forfeit two "
            "months' rent, namely Rs. 56,000, out of the security deposit, and the notice in clause 5 shall not "
            "excuse that forfeiture."),
    ("7.", "The Lessee shall pay the actual electricity and water charges for the said premises directly to the "
            "supplying authority. The relevant start date meter readings are 4,182 units (electricity) and 96 "
            "kilolitres (water)."),
    ("8.", "The Lessee shall pay the society maintenance charges for the said premises up to Rs. 3,000 per month. "
            "Any maintenance charge above Rs. 3,000 per month, and any special levy raised by the society for "
            "structural repairs, shall be borne by the Lessor."),
    ("9.", "The Lessee shall pay a one time transfer fee of Rs. 5,000 to the society for recording the Lessee's "
            "occupation. This fee is non refundable and is in addition to the security deposit."),
    ("10.", "If the rent is not paid on or before the 5th day of the month, the Lessee shall pay interest on the "
             "arrears at 2 per cent per month, or part of a month, until payment. Non payment of rent for two "
             "consecutive months shall entitle the Lessor to terminate this lease and re enter the said premises "
             "after giving fifteen days' written notice."),
    ("11.", "At the time of vacating, the Lessee shall pay Rs. 15,000 towards repainting of the said premises. "
             "This amount is payable whether or not the Lessor decides to repaint the said premises, and shall be "
             "deducted from the security deposit if it is not paid separately."),
    ("12.", "The Lessee shall use the said premises for residential purposes only and shall not carry on any trade, "
             "business or profession in it. The Lessee shall not sub let the said premises or any part of it, or "
             "assign or transfer this lease in any manner."),
    ("13.", "The Lessee shall not make any structural alteration or addition to the said premises, and shall not "
             "install any fitting that requires drilling into the walls, without the Lessor's prior written consent. "
             "The Lessee may keep domestic pets only with the Lessor's prior written consent."),
    ("14.", "The Lessor or an authorised agent shall have the right to enter and inspect the said premises at a "
             "reasonable time after giving the Lessee 24 hours' notice, and in an emergency without notice."),
    ("15.", "The Lessee shall keep the said premises in good and tenantable condition, shall not cause nuisance to "
             "the neighbours, and shall hand over the said premises in the same condition at the end of the lease, "
             "ordinary wear and tear excepted."),
    ("16.", "Any dispute arising out of or in connection with this agreement shall be subject to the exclusive "
             "jurisdiction of the courts at Hyderabad."),
]
for n, t in items:
    story.append(Paragraph("<b>%s</b> %s" % (n, t), clause))

story.append(Spacer(1, 10))
story.append(Paragraph("SCHEDULE OF PAYMENTS", h))
data = [
    ["Item", "Amount", "When payable"],
    ["Monthly rent", "Rs. 28,000", "In advance, by the 5th of each month"],
    ["Security deposit", "Rs. 84,000", "Paid on the date of this agreement"],
    ["Rent in lieu of notice", "Rs. 56,000", "On vacating without two months' notice"],
    ["Forfeiture inside lock-in", "Rs. 56,000", "On vacating before 31 October 2026"],
    ["Society transfer fee", "Rs. 5,000", "One time, non refundable"],
    ["Repainting on vacating", "Rs. 15,000", "At the time of vacating"],
    ["Society maintenance", "Up to Rs. 3,000 per month", "Monthly, above this the Lessor pays"],
    ["Late rent interest", "2 per cent per month", "On arrears after the 5th"],
]
tbl = Table(data, colWidths=[52 * mm, 42 * mm, 66 * mm])
tbl.setStyle(TableStyle([
    ("FONT", (0, 0), (-1, -1), "Times-Roman", 9.5),
    ("FONT", (0, 0), (-1, 0), "Times-Bold", 9.5),
    ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#999999")),
    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eeeeee")),
    ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ("TOPPADDING", (0, 0), (-1, -1), 4),
    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
]))
story.append(tbl)

story.append(Spacer(1, 16))
story.append(Paragraph("IN WITNESS WHEREOF the parties have set their hands on the day and year first above written.", body))
story.append(Spacer(1, 22))
sig = [
    ["__________________________", "__________________________"],
    ["Ramesh Kumar Rao (Lessor)", "Priya Sharma (Lessee)"],
]
st = Table(sig, colWidths=[80 * mm, 80 * mm])
st.setStyle(TableStyle([("FONT", (0, 0), (-1, -1), "Times-Roman", 9.5), ("TOPPADDING", (0, 1), (-1, 1), 2)]))
story.append(st)

story.append(Spacer(1, 18))
story.append(Paragraph("WITNESSES", h))
story.append(Paragraph("1. Anand Verma, 8-3-214, Srinagar Colony, Hyderabad 500073.", small))
story.append(Paragraph("2. Kavita Reddy, Flat 201, Sai Residency, Kondapur, Hyderabad 500084.", small))

story.append(Spacer(1, 14))
story.append(Paragraph("ANNEXURE 1 - FIXTURES AND FITTINGS HANDED OVER", h))
story.append(Paragraph(
    "One split air conditioner in the master bedroom, one split air conditioner in the living room, two ceiling "
    "fans, a geyser in each bathroom, a modular kitchen with a four burner hob and chimney, a refrigerator, a "
    "washing machine, and the light fittings in all rooms. The Lessee shall return all of the above in working "
    "condition at the end of the lease, ordinary wear and tear excepted.", small))

doc = SimpleDocTemplate(OUT, pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=20 * mm,
                        bottomMargin=18 * mm, title="Residential Rental Agreement - Specimen",
                        author="Specimen")
doc.build(story, onFirstPage=banner, onLaterPages=banner)
print("wrote", OUT)
