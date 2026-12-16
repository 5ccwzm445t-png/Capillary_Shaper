import sys
from build123d import *
a = import_step("original/Urmodell.step").moved(Location((0,0,1.8202540378444)))
b = import_step(sys.argv[1])
print("vol orig %.4f new %.4f diff %+.4f mm3" % (a.volume, b.volume, b.volume-a.volume))
xs = [-50.3 + i*10.06 for i in range(11)]; ys=[-8.41,-4.13,0.07,4.21,8.43]; zs=[-15.2+i*4.03 for i in range(11)]
rows=[]
for i in range(10):
  for j in range(4):
    for k in range(10):
      bx = Box(xs[i+1]-xs[i], ys[j+1]-ys[j], zs[k+1]-zs[k], align=Align.MIN).moved(Location((xs[i],ys[j],zs[k])))
      va = (a & bx).volume; vb = (b & bx).volume
      if abs(va-vb) > 0.002: rows.append((vb-va, (round(xs[i]+5,1), round((ys[j]+ys[j+1])/2,1), round(zs[k]+2,1))))
rows.sort(key=lambda r:-abs(r[0]))
for r in rows[:25]: print("  %+.4f mm3 at cell %s" % r)
print("cells differing >0.002 mm3:", len(rows))
