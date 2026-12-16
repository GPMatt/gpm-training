import base64,sys
s=open('signature.src.html').read()
icon=base64.b64encode(open('icon96.png','rb').read()).decode()
s=s.replace('__OAK__',open('oakwood.svg.part').read()).replace('__ICON__',icon)
open('sig/index.html','w').write(s)
