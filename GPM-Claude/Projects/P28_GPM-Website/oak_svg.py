# Line drawing of The Oakwood Manor courtyard, traced on a 1200x800 grid over GPM's listing photo.
o=[];A=o.append
A('<svg class="scene" viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Fine-line drawing of The Oakwood Manor, a tall brick apartment building with two wings around a landscaped courtyard, framed by trees">')
A('<rect class="paper" width="1200" height="800"/>')
A('<circle class="sun fl" cx="760" cy="110" r="46" fill="var(--pale)"/><path class="ln thin" d="M380 80l8 6 8-6M404 66l6 5 6-5"/>')
# rooftop: tanks + mast
A('<circle class="ln fl wn" cx="584" cy="184" r="18"/><circle class="ln fl wn" cx="594" cy="211" r="17"/><circle class="ln fl wn" cx="640" cy="208" r="17"/>')
A('<path class="ln thin" d="M681 228V82M672 100h18M676 120h10M681 150l24-14M604 228v-18M574 228v-12"/>')
# center block + raised tower (stepped parapet)
A('<path class="ln draw fl bld" pathLength="1" d="M330 690V300H352V292H445V268H530V228H556V216H600V228H696V276H790V280H856V690Z"/>')
A('<path class="ln" d="M445 268V640M790 280V640M530 228V268M696 228V276"/>')
A('<path class="ln thin" d="M445 290H790M330 540H856M330 590H856M445 250h85M696 258h94"/>')
A('<path class="ln thin" d="M556 248l8 -8 8 8v10h-16zM632 248l8 -8 8 8v10h-16z"/>')
def wins(xs,ys,w=18,h=26,lit=()):
    for x in xs:
        for y in ys:
            c='win ln fl' if (x,y) in lit else 'ln fl wn'
            A(f'<rect class="{c}" x="{x-w/2:.0f}" y="{y-h/2:.0f}" width="{w}" height="{h}"/>')
wins([350,388,428,465,575,613,728,760,800,838],[312,363,413,463,515,562],lit={(465,413),(613,312),(760,463),(388,515),(838,363),(575,562)})
wins([523,663],[312,363,413,463,515,562],w=26,h=28,lit={(523,413),(663,515)})
A('<path class="ln thin" d="M506 330h34M506 381h34M506 431h34M506 481h34M506 533h34M646 330h34M646 381h34M646 431h34M646 481h34M646 533h34"/>')
# arcade / entrance
A('<path class="ln" d="M560 640V598A33 33 0 0 1 626 598V640"/><path class="ln thin" d="M470 640V600M510 640V600M676 640V600M716 640V600"/>')
# left near wing (perspective)
A('<path class="ln draw fl bld" pathLength="1" d="M0 0H300V520L330 545V690H0Z"/>')
A('<path class="ln thin" d="M0 505L330 545M0 520L330 556M0 600L330 620"/><path class="ln" d="M0 690H330"/>')
wins([18,145],[575],w=34,h=46,lit={(145,575)})
wins([142,22],[665],w=34,h=40)
wins([262],[480,580],w=20,h=40,lit={(262,480)})
wins([300],[520],w=16,h=40)
wins([218],[30],w=22,h=40)
# right near wing
A('<path class="ln draw fl bld" pathLength="1" d="M860 690V10L900 0H1200V690Z"/>')
A('<path class="ln thin" d="M860 552L1200 510M860 566L1200 524M860 600L1200 600"/><path class="ln" d="M856 690H1200"/>')
wins([890],[120,215,320,430,515,580],w=18,h=40,lit={(890,320)})
wins([935],[130,215,320,405,490,580],w=22,h=46,lit={(935,490)})
wins([1180],[75,175,380,470,575,660],w=34,h=50,lit={(1180,380)})
# courtyard: steps, planters, umbrellas, pool
A('<path class="ln thin" d="M270 780H430M276 765H426M282 750H420M290 735H414M298 720H408M760 780H930M766 765H924M772 750H918M780 735H912M788 720H904"/>')
A('<path class="ln thin" d="M455 690H610M465 676H600M540 662H650"/><rect class="ln fl stn" x="560" y="648" width="92" height="16"/>')
for x,w in [(215,75),(430,60),(700,56),(900,68)]:
    A(f'<rect class="ln fl sgn" x="{x}" y="706" width="{w}" height="60"/><path class="ln fl hdg" d="M{x-6} 700C{x+4} 688 {x+w-4} 688 {x+w+6} 700Z"/>')
for cx,c in [(380,'um'),(447,'um'),(782,'umb')]:
    A(f'<path class="ln fl {c}" d="M{cx-32} 602Q{cx} 582 {cx+32} 602Z"/><path class="ln thin" d="M{cx} 602V640"/>')
A('<path class="ln fl hdg" d="M300 690C290 668 330 650 360 662C400 650 430 676 420 690ZM800 692C792 670 830 652 860 664C890 652 920 676 910 692Z"/>')
A('<path class="ln" d="M0 690H1200M0 786H1200"/><path class="ln thin" d="M0 700C120 720 180 735 215 740M1200 700C1100 715 1020 730 968 740"/>')
# trees in front
A('<path class="ln fl tree" d="M0 0H330C350 30 340 60 360 80C390 100 380 150 400 180C430 200 420 250 440 280C470 300 500 330 480 360C460 380 430 380 420 410C390 430 350 420 330 450C300 470 260 460 230 480C200 500 160 480 130 490C100 495 80 470 50 470C30 480 10 470 0 470Z"/>')
A('<path class="ln" d="M22 740C30 640 40 520 58 400M60 740C62 640 70 520 80 400"/><path class="ln thin" d="M70 430C100 400 140 380 180 370M58 450C40 430 20 420 0 415"/>')
A('<path class="ln fl tree" d="M880 0H1150C1160 40 1140 80 1150 120C1160 170 1130 210 1140 250C1150 300 1120 330 1110 370C1100 420 1080 450 1080 490C1070 530 1040 560 1000 555C970 550 950 520 940 490C920 450 930 410 910 380C890 340 900 300 890 260C870 220 880 170 870 130C860 90 880 40 880 0Z"/>')
A('<path class="ln" d="M1040 690V470M1060 690V470"/>')
A('<path class="ln fl tree" d="M325 578C318 552 345 534 372 538C402 534 420 556 414 580C410 600 390 606 368 604C345 606 330 598 325 578Z"/><path class="ln fl tree" d="M682 590C676 566 700 550 728 553C758 550 780 570 772 594C768 612 748 620 726 618C702 620 686 610 682 590Z"/>')
A('</svg>')
open('oakwood.svg.part','w').write('\n'.join(o))
