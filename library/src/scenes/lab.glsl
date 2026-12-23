// spp 200
// exposure 1.1
// denoise 2.2
// edge .1
#define EPS .0006
#define TMAX 160.
#define LIGHTS 3
#define BOUNCES 8
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(-3.2,3.7,11.4); ta=vec3(-1.5,2.45,-2.); fl=2.15; ap=.13; fd=10.9; sh=vec2(0); }
vec3 env(vec3 d){ return vec3(.9,1.,1.1); }
void light(int i,out vec3 c,out vec3 u,out vec3 v,out vec3 e){ c=vec3(float(i-1)*22.,29.,-22.); u=vec3(3.,0,0); v=vec3(0,0,30.); e=vec3(9.,9.6,10.); }
// unit: 1 dm. 1 bench, 2 rack, 3 glass, 4 liquid, 5 wall, 6 lamp, 7 steel, 8 cabinet, 9 floor, 10 screen, 11 cap, 12 shelf bottle, 13 dark
float tube(vec3 p,float lv,int cl){ float d=1e9; float r=length(vec3(p.x,min(p.y-.16,0.),p.z)); float o=max(abs(r-.155)-.006,p.y-2.); U(d,o,3); U(d,max(r-.140,p.y-lv),cl); U(d,ext(length(p.xz)-.18,p.y-2.02,.16,.03),11); return d; }
float map(vec3 p){
  float d=1e9;
  U(d,box(p-vec3(4.,-.3,0),vec3(28.,.3,6.),.08),1); U(d,p.y+9.,9); U(d,30.-p.y,5); U(d,p.z+52.,5); U(d,34.-abs(p.x),5); U(d,30.-p.z,5);
  vec3 l=vec3(abs(p.x)-22.*step(11.,abs(p.x)),p.y-29.4,p.z+22.); U(d,box(l,vec3(3.,.3,30.),.05),6);
  vec3 q=p-vec3(1.4,0,1.); float i=clamp(floor(q.x/.62+.5),-4.,4.),j=q.z>0.?1.:0.; vec3 t=vec3(q.x-i*.62,q.y-.22,q.z-(j-.5)*.70); float h=hash(vec2(i,j)+.7);
  float rb=box(q-vec3(0,1.2,0),vec3(3.,1.35,.85),0.); if(rb>.3) U(d,rb,2); else if(rb<d) { int k=gm; float x=tube(t,.55+.95*h,h>.72?14:4); if(x<d) d=x; else gm=k;
    float pl=min(box(q-vec3(0,.10,0),vec3(3.,.09,.80),.05),box(q-vec3(0,1.38,0),vec3(3.,.045,.80),.03)); pl=max(pl,-(length(t.xz)-.19)*step(.5,q.y)-10.*step(q.y,.5)); U(d,pl,2); U(d,box(vec3(abs(q.x)-2.94,q.y-.72,q.z),vec3(.05,.70,.78),.03),2); }
  float fb=box(p-vec3(-6.4,3.2,-7.),vec3(1.7,3.3,2.),0.); if(fb>.3) U(d,fb,8); else if(fb<d) { vec3 f=p-vec3(-6.4,0,-7.); U(d,box(f-vec3(0,.25,0),vec3(1.5,.25,1.9),.12),8); U(d,box(f-vec3(0,2.6,-1.2),vec3(.55,2.4,.45),.2),8); vec3 g=f-vec3(0,4.3,.1); g.yz*=rot(.5); U(d,cap(g,vec3(0,0,-.6),vec3(0,0,.9),.42),8); U(d,cap(g,vec3(.22,.35,-.6),vec3(.22,1.6,-1.),.17),13); U(d,cap(g,vec3(-.22,.35,-.6),vec3(-.22,1.6,-1.),.17),13); U(d,cyl(f-vec3(0,3.05,.35),.30,.55,.05),7); U(d,box(f-vec3(0,1.95,.35),vec3(1.05,.08,1.),.03),13); U(d,cyl((f-vec3(.75,1.4,-1.2)).yxz,.36,.18,.03),13); }
  float wb=-26.5-p.z; if(wb<-0.3) U(d,-wb,8); else { vec3 b=p-vec3(0,0,-30.); U(d,box(b-vec3(0,-4.6,0),vec3(30.,4.3,3.),.05),8); U(d,box(b-vec3(0,.0,0),vec3(30.4,.25,3.3),.05),1); float sx=mod(b.x,7.)-3.5; U(d,box(vec3(sx,b.y+4.6,b.z-3.02),vec3(.03,4.2,.05),.0),13);
  for(int s=0;s<2;s++){ float y=9.+6.*float(s); U(d,box(b-vec3(0,y,-1.),vec3(26.,.15,1.8),.05),7); float bx=floor(b.x/1.5),hh=hash(vec2(bx,float(s))); vec3 o=vec3(b.x-(bx+.5)*1.5,b.y-y-.15,b.z+1.); if(abs(b.x)<25.) U(d,cyl(o-vec3(0,.6+.8*hh,0),.42+.16*hh,.6+.8*hh,.12),hh>.6?4:12); }
  U(d,box(b-vec3(9.,3.6,.5),vec3(3.4,2.1,.15),.06),13); U(d,box(b-vec3(9.,3.6,.66),vec3(3.2,1.9,.02),.01),10); }
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.24,.40,.47),.6,0.,0.,0.,vec3(0),.6);
  if(m==1){ q.c=vec3(.50,.55,.58); q.rough=.36; }
  if(m==2){ q.c=vec3(.84,.86,.87); q.rough=.35; }
  if(m==3){ q.glass=1.5; q.c=vec3(.985,.995,.995); q.e.x=.013; }
  if(m==4){ q.c=vec3(.01,.40,.40); q.rough=.15; q.coat=.8; q.e=-vec3(.0,.06,.06); }
  if(m==14){ q.c=vec3(.80,.32,.06); q.rough=.15; q.coat=.8; q.e=-vec3(.07,.02,.0); }
  if(m==6) q.e=vec3(9.,9.6,10.);
  if(m==7){ q.c=vec3(.78,.80,.82); q.metal=1.; q.rough=.3; }
  if(m==8){ q.c=vec3(.62,.66,.69); q.rough=.35; q.coat=.3; }
  if(m==9){ q.c=vec3(.22,.28,.32); q.rough=.2; }
  if(m==10) q.e=mix(vec3(.02,.22,.30),vec3(.08,.50,.55),fract(p.y*.2));
  if(m==11){ q.c=vec3(.02,.17,.25); q.rough=.35; }
  if(m==12){ q.c=vec3(.75,.80,.82); q.rough=.2; q.coat=.6; }
  if(m==13){ q.c=vec3(.05,.06,.075); q.rough=.35; }
  return q;
}
