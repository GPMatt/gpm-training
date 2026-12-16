import base64,sys
s=open('signature.src.html').read()
icon=base64.b64encode(open('icon96.png','rb').read()).decode()
s=s.replace('__MANOR__',open('manor.svg.part').read()).replace('__ICON__',icon)
open('sig/index.html','w').write(s)
