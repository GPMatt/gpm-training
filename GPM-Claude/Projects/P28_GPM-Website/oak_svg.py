# Line drawing of The Oakwood Manor, traced on a 1200x800 grid over the real photo.
o=[]
A=o.append
A('<svg class="scene" viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Fine-line drawing of The Oakwood Manor, a six-storey brick apartment building framed by tall trees, with its sign on the lawn">')
A('<rect class="paper" width="1200" height="800"/>')
A('<circle class="sun fl" cx="445" cy="118" r="44" fill="var(--pale)"/>')
A('<path class="ln thin" d="M412 96l8 6 8-6M436 82l6 5 6-5"/>')
# buildings (filled so trees read in front later)
A('<path class="ln draw fl bld" pathLength="1" d="M0 96H250V52H300V62H352V102H360V228H410V214H490V206H526V214H780V0H1200V552H780V590H360V566H0Z"/>')
A('<path class="ln" d="M352 102V470M360 228V590M780 214V552"/>')
# stone bases and cornices
A('<path class="ln thin" d="M0 515H340M0 470H150M160 440H345M780 510H1200M780 368H1200M780 432H1200M360 488H780M360 246H780"/>')
def wins(xs,ys,w=18,h=26,lit=()):
    for x in xs:
        for y in ys:
            c='win ln fl' if (x,y) in lit else 'ln fl wn'
            A(f'<rect class="{c}" x="{x-w/2:.0f}" y="{y-h/2:.0f}" width="{w}" height="{h}"/>')
# center block
wins([383,410,445,472,570,605,650,690,735],[258,298,340,382,428,470],lit={(445,340),(605,298),(570,428),(735,382),(410,470)})
wins([525],[258,298,340,382,428,470],w=26,h=28,lit={(525,382)})
A('<path class="ln thin" d="M510 286H540M510 328H540M510 370H540M510 412H540M510 456H540"/>')
# right wing
wins([850,945,1008,1075,1148],[50,130,245,325,398,470],w=30,h=40,lit={(945,325),(1148,245),(1075,470),(1008,130)})
wins([850,945,1075,1140],[535],w=30,h=22)
# left wing
wins([18,62,205,280,312,338],[120,200,270,345,410,478],w=26,h=36,lit={(62,410),(280,270)})
wins([18,62],[540],w=26,h=22)
# entrance, steps, hedges
A('<path class="ln" d="M498 540V505H548V540"/><rect class="win ln fl" x="510" y="512" width="26" height="28"/>')
A('<path class="ln thin" d="M404 595H520M410 588H516M416 581H512M422 574H508M428 567H504"/><path class="ln" d="M450 555V595M508 548V592"/>')
A('<path class="ln fl hdg" d="M318 580C312 556 330 538 362 540C392 538 412 552 410 580Z"/><path class="ln fl hdg" d="M514 580C510 560 530 548 560 550C590 548 604 562 600 580Z"/>')
# ground
A('<path class="ln" d="M0 594H1200"/><path class="ln thin" d="M0 604H700M948 604H1200M0 640C200 628 380 622 560 620"/>')
# trees (filled: they sit in front of the building)
A('<path class="ln fl tree" d="M0 0H430C440 40 470 60 520 90C500 130 470 150 470 190C440 210 430 250 440 290C420 320 400 340 430 370C400 400 350 410 320 450C280 470 230 455 190 470C150 480 120 460 90 470C50 460 20 440 0 450Z"/>')
A('<path class="ln" d="M100 610C108 480 112 300 112 0M140 610C134 470 136 300 140 0"/><path class="ln thin" d="M150 560C152 500 156 450 165 400M112 300C80 260 60 240 30 230M140 260C170 230 200 220 240 200"/>')
A('<path class="ln fl tree" d="M540 0H880C900 60 860 100 870 150C880 200 850 240 860 290C870 340 840 380 830 420C820 460 780 470 750 475C720 480 700 470 680 460C640 450 600 420 590 380C560 350 530 320 540 270C520 230 515 190 530 150C520 100 530 50 540 0Z"/>')
A('<path class="ln" d="M690 600V330M712 600V330"/><path class="ln thin" d="M700 380C670 350 640 340 610 330M705 360C740 330 770 320 800 310"/>')
A('<path class="ln fl tree" d="M860 0H1190C1200 40 1180 80 1190 120C1180 170 1150 200 1120 230C1090 260 1050 270 1030 300C1000 300 960 280 940 250C900 240 870 210 880 170C860 130 870 80 860 40Z"/>')
A('<path class="ln" d="M1020 548V290M1040 548V290"/>')
A('<path class="ln fl tree" d="M565 540C560 505 600 488 630 495C665 488 700 505 695 540C690 575 660 590 630 588C600 590 570 575 565 540Z"/><path class="ln thin" d="M625 588V620"/>')
A('<path class="ln fl tree" d="M960 590C952 565 975 545 1000 548C1030 545 1052 568 1045 592C1040 615 1020 628 1000 626C980 628 965 612 960 590Z"/>')
# the sign
A('<rect class="ln draw fl sgn" pathLength="1" x="700" y="478" width="240" height="102"/><rect class="ln fl stn" x="696" y="580" width="252" height="52"/><path class="ln" d="M696 478H944"/>')
A('<text class="sg" x="820" y="510" text-anchor="middle" font-size="22">THE</text><text class="sg" x="820" y="534" text-anchor="middle" font-size="22">OAKWOOD MANOR</text>')
A('<path class="ln thin" d="M736 546H906"/><text class="sg" x="733" y="573" font-size="17" letter-spacing="1.5">RENTALS</text><text class="sg" x="822" y="600" text-anchor="middle" font-size="16">5 4 7</text>')
A('<path class="ln thin" d="M680 640c40-6 220-8 270 0M776 610v28M948 610v28"/>')
A('</svg>')
open('oakwood.svg.part','w').write('\n'.join(o))
