from pathlib import Path
from PIL import Image,ImageDraw
from fontTools.ttLib import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont as PDFfont
from reportlab.lib.utils import ImageReader
import re,shutil

def create(out):
    fs=Path(__file__).resolve().parents[1]/'node_modules/@fontsource'
    for key,sub,sample in [('latin','latin','Atlas 0123456789'),('thai','thai','สวัสดี'),('sc','chinese-simplified','中文')]:
        name='noto-sans-'+('sc' if key=='sc' else 'thai')
        pkg=fs/name
        f=TTFont(pkg/'files'/f'{name}-{sub}-400-normal.woff',recalcTimestamp=False)
        assert all(ord(c) in f.getBestCmap() for c in sample)
        f.flavor=None
        f.save(out/(key+'.ttf'))
        shutil.copyfile(pkg/'LICENSE',out/(key+'.LICENSE'))
        pdfmetrics.registerFont(PDFfont(key,str(out/(key+'.ttf'))))
    for n in range(4):
        pic=Image.new('RGB',(4096,3072),'#fafafa')
        brush=ImageDraw.Draw(pic)
        for x in range(0,4096,128):
            for y in range(0,3072,128):
                if (x//128+y//128+n)%2:brush.rectangle((x,y,x+127,y+127),['#357cb7','#ae7133','#366b41','#60338e'][n])
        brush.line((0,0,4095,3071),'red',11)
        pic.save(out/f'image{n}.png')
        if n==0:pic.resize((2048,1536)).save(out/'plate.png')
    for j in range(6):
        frames=[]
        for i in range(60):
            frame=Image.new('RGB',(320,240),'#f5f5f5')
            x=i*4+5*j
            draw=ImageDraw.Draw(frame)
            draw.rectangle((x,0,x+31,239),(30+30*j,80,180))
            draw.line((0,12*j,319,239),'#111111',2)
            frames.append(frame)
        frames[0].save(out/f'motion{j}.gif',save_all=True,append_images=frames[1:],loop=0,duration=40,disposal=[2,3]*30,optimize=False)
    target=out/'slides.pdf'
    pdf=Canvas(str(target),pagesize=(612,792),invariant=1,pageCompression=1)
    pdf.setAuthor('');pdf.setTitle('T3')
    plate=ImageReader(str(out/'plate.png'))
    for page in range(1,321):
        pdf.bookmarkPage(str(page));pdf.addOutlineEntry(f'Page {page}',str(page))
        pdf.setLineWidth(.3);pdf.setStrokeColorRGB(.75,.8,.9)
        pdf.grid(range(30,590,20),range(30,756,20))
        for i,(font,txt) in enumerate([('latin',f'Atlas {page}   y = {page} x + 1'),('thai','สวัสดี'),('sc','中文')]):
            pdf.setFont(font,20);pdf.drawString(48,710-34*i,txt)
        if page%2==0:pdf.drawImage(plate,50,120,512,384)
        pdf.showPage()
    pdf.save()
    target.write_bytes(re.sub(rb'/(?:CreationDate|ModDate)\s*\([^)]*\)',lambda m:b' '*len(m[0]),target.read_bytes()))
