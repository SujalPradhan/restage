// spp 200
// exposure 1.3
// denoise 2.5
#define EPS .0003
#define TMAX 60.
#define LIGHTS 2
#define BOUNCES 6
const vec3 S0=normalize(vec3(-.8,.22,-.55));
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(2.35,1.58,4.1); ta=vec3(-.45,1.13,-2.6); fl=1.42; ap=.010; fd=4.8; sh=vec2(0); }
vec3 env(vec3 d){ return farCity(d*vec3(1,1,1)+vec3(0,.06,0),sky(d,S0)*1.35,vec3(.36,.44,.56)); }
void light(int i,out vec3 c,out vec3 u,out vec3 v,out vec3 e){ if(i==0){ c=vec3(0,1.7,-6.); u=vec3(5.4,0,0); v=vec3(0,1.65,0); e=vec3(-8.); } else { c=vec3(0,2.315,-.4); u=vec3(.035,0,0); v=vec3(0,0,2.3); e=vec3(17.,12.5,8.5); } }
// 1 carpet, 2 ceiling, 3 oak slats, 4 frame, 5 table top, 6 leather, 7 chrome, 8 glow, 9 screen, 10 plaster, 11 paper
float chair(vec3 p){
  float d=1e9;
  vec3 s=p-vec3(0,.47,0); s.y-=.25*s.x*s.x*.6; float seat=box(s,vec3(.245,.038,.235),.034);
  vec3 b=p-vec3(.0,.80,.0); b.x-=.225+.10*(b.y+.1)-.55*b.z*b.z; float back=box(b,vec3(.026,.30,.235),.025);
  U(d,smin(seat,back,.12)*.85,6);
  vec3 a=vec3(p.x+.0,p.y,abs(p.z)-.265); float arm=max(abs(length(max(abs(a.xy-vec2(.03,.56))-vec2(.13,.05),0.))-.05)-.009,abs(a.z)-.014); U(d,arm,7);
  U(d,cyl(p-vec3(0,.24,0),.026,.20,.004),7);
  float an=atan(p.z,p.x),k=2.*PI/5.,q=mod(an+k*.5,k)-k*.5; vec2 r=vec2(cos(q),sin(q))*length(p.xz); U(d,box(vec3(r.x-.15,p.y-.055-.03*(1.-r.x*3.),r.y),vec3(.15,.012,.017),.008)*.9,7);
  U(d,length(vec3(r.x-.29,p.y-.026,r.y))-.026,7);
  return d;
}
float map(vec3 p){
  float d=1e9; float o=-6.2-p.z; U(d,max(p.y,o),1); U(d,max(3.35-p.y,o),2);
  U(d,max(min(5.53-p.x,box(vec3(p.x-5.52,p.y-2.,mod(p.z,.09)-.045),vec3(.022,3.,.030),.003)),max(p.x-6.,o)),3);
  U(d,max(p.x+5.5,o),10); U(d,7.5-p.z,10);
  float mx=abs(mod(p.x+.9,1.8)-.9); float fr=max(abs(p.z+6.)-.06,min(mx-.028,min(abs(p.y-.08)-.08,abs(p.y-3.28)-.09))); U(d,max(fr,-(p.z+6.5)),4);
  vec3 t=p-vec3(0,.735,-.4); float e=pow(pow(abs(t.x)/.72,2.6)+pow(abs(t.z)/2.55,2.6),1./2.6);
  U(d,ext((e-1.)*.56,t.y,.022,.012),5);
  U(d,box(vec3(t.x,t.y+.38,abs(t.z)-1.35),vec3(.26,.35,.05),.02),4); U(d,box(vec3(t.x,t.y+.72,abs(t.z)-1.35),vec3(.36,.013,.28),.01),4);
  vec3 c=p-vec3(0,0,-.4); c.x=abs(c.x); float iz=clamp(floor(c.z/.92+.5),-2.,2.); c.z-=iz*.92; c.x-=.98+.03*hash(vec2(iz,sign(p.x))); float cb=box(c-vec3(.08,.56,0),vec3(.42,.58,.36),0.); if(cb>.12) U(d,cb,6); else if(cb<d) { int k=gm; float x=chair(c); if(x<d) d=x; else gm=k; }
  vec3 l=p-vec3(0,2.36,-.4); U(d,box(l,vec3(.045,.03,2.36),.008),4); U(d,box(l+vec3(0,.031,0),vec3(.036,.004,2.33),.002),8);
  U(d,max(length(vec2(l.x,abs(l.z)-1.7))-.005,2.37-p.y),4);
  U(d,box(p-vec3(-5.46,1.62,-1.4),vec3(.03,.72,1.28),.012),4); U(d,box(p-vec3(-5.445,1.62,-1.4),vec3(.03,.70,1.26),.006),9);
  vec3 n=p-vec3(0,.765,-.4); float jz=clamp(floor(n.z/.92+.5),-2.,2.); n.z-=jz*.92; n.x=abs(n.x)-.40; n.xz*=rot(.12*hash(vec2(jz,3.))-.06); U(d,box(n,vec3(.105,.004,.148),.002),11);
  U(d,cap(n,vec3(-.14,.008,-.07),vec3(-.14,.008,.07),.0045),4);
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.72,.72,.71),.8,0.,0.,0.,vec3(0),.5);
  if(m==1){ vec2 u=p.xz*60.; q.c=mix(vec3(.15,.17,.205),vec3(.215,.24,.28),noise(u)*.6+.4*noise(p.xz*3.)); q.rough=1.; q.spec=.1; }
  if(m==2){ q.c=vec3(.76); if(abs(abs(p.x)-3.1)<.05&&abs(p.z)<5.5) q.e=vec3(3.4,2.6,1.9); }
  if(m==3){ float v=fbm(vec2(p.y*1.4,floor(p.z/.09)*3.7)*vec2(2.,1.)+noise(p.yz*vec2(3.,60.))); q.c=mix(vec3(.27,.155,.085),vec3(.44,.27,.15),v); q.rough=.45; }
  if(m==4){ q.c=vec3(.028,.030,.034); q.rough=.35; }
  if(m==5){ float v=fbm(vec2(p.x*9.+.6*noise(p.xz*vec2(2.,.7)),p.z*.7)); q.c=mix(vec3(.105,.055,.030),vec3(.24,.135,.075),v); q.rough=.24; q.coat=.7; }
  if(m==6){ q.c=vec3(.055,.070,.095); q.rough=.45; }
  if(m==7){ q.c=vec3(.80,.81,.83); q.metal=1.; q.rough=.14; }
  if(m==8) q.e=vec3(17.,12.5,8.5);
  if(m==9){ vec2 u=(p.zy-vec2(-1.4,1.62))/vec2(1.26,.70); q.c=vec3(.01); q.coat=.8; q.spec=0.; q.e=mix(vec3(.02,.06,.15),vec3(.05,.17,.34),.5+.5*u.y+.3*u.x); }
  if(m==11){ q.c=vec3(.85); }
  return q;
}
