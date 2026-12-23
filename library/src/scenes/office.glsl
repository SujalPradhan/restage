// spp 170
// exposure 1.1
// denoise 2.5
#define EPS .0003
#define TMAX 80.
#define SUN normalize(vec3(-.70,.40,-.42))
#define SUNR .010
#define SUNC vec3(8.4,6.7,5.)
#define LIGHTS 4
#define BOUNCES 6
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(1.1,1.55,6.6); ta=vec3(-1.35,1.30,-6.); fl=1.32; ap=.012; fd=7.; sh=vec2(0); }
vec3 env(vec3 d){ return farCity(d+vec3(0,.05,0),sky(d,SUN)*1.35,vec3(.36,.45,.58)); }
void light(int i,out vec3 c,out vec3 u,out vec3 v,out vec3 e){ e=vec3(-2.6); float z=i==0?2.:-9.; c=vec3(-4.6,1.6,z); u=vec3(0,0,5.5); v=vec3(0,1.55,0); if(i>1){ c=vec3(i==2?1.:-1.75,2.86,-5.); u=vec3(.06,0,0); v=vec3(0,0,10.); e=vec3(7.,5.7,4.3); } }
// 1 floor, 2 ceiling, 3 frame, 4 desk top, 5 dark metal, 6 screen, 7 fabric, 8 oak wall, 9 lamp, 10 white, 11 plant, 12 glass, 13 rug
float task(vec3 p){
  float d=1e9;
  vec3 s=p-vec3(0,.48,0); float a=box(s,vec3(.235,.04,.225),.038); vec3 b=p-vec3(0,.84,.23); b.z+=.5*b.x*b.x-.10*b.y; float k=box(b,vec3(.215,.27,.022),.02); U(d,min(a,k)*.9,7);
  U(d,cap(p,vec3(0,.46,.12),vec3(0,.70,.25),.018),5); U(d,cyl(p-vec3(0,.26,0),.024,.2,.003),5);
  float an=atan(p.z,p.x),q=2.*PI/5.; an=mod(an+q*.5,q)-q*.5; vec2 r=vec2(cos(an),sin(an))*length(p.xz); U(d,box(vec3(r.x-.14,p.y-.06,r.y),vec3(.15,.012,.016),.008),5); U(d,length(vec3(r.x-.28,p.y-.028,r.y))-.028,5);
  return d;
}
float desk(vec3 p){
  float d=1e9; vec3 o=p; p.z=abs(p.z);
  U(d,box(o-vec3(0,.735,0),vec3(1.55,.015,.80),.006),4);
  vec3 g=vec3(abs(o.x)-1.47,o.y-.36,o.z); U(d,max(box(g,vec3(.025,.36,.74),.008),-box(g+vec3(0,.03,0),vec3(.05,.36,.69),0.)),5);
  U(d,box(o-vec3(0,.95,0),vec3(1.45,.20,.014),.010),7);
  vec3 m=vec3(abs(p.x)-.74,p.y-1.03,p.z-.24); U(d,box(m,vec3(.335,.195,.011),.008),5); U(d,box(m-vec3(0,0,.0085),vec3(.327,.187,.004),.002),6);
  U(d,box(m+vec3(0,.19,.03),vec3(.025,.12,.010),.004),5); U(d,box(m+vec3(0,.287,.01),vec3(.12,.005,.08),.003),5);
  U(d,box(vec3(abs(p.x)-.74,p.y-.757,p.z-.55),vec3(.21,.008,.06),.004),10);
  return d;
}
float map(vec3 p){
  float d=1e9; float o=-4.8-p.x; U(d,max(p.y,o),1); U(d,max(3.05-p.y,o),2);
  float mz=abs(mod(p.z,1.6)-.8); float fr=max(abs(p.x+4.6)-.07,min(mz-.03,min(abs(p.y-.05)-.06,min(abs(p.y-2.98)-.09,abs(p.y-.86)-.022)))); U(d,fr,3);
  U(d,box(vec3(p.x+4.35,p.y-1.5,mod(p.z+2.4,8.)-4.),vec3(.24,1.6,.24),.012),10);
  U(d,box(vec3(p.x-4.8,p.y-2.,mod(p.z,1.2)-.6),vec3(.2,2.,.594),.006),8); U(d,max(p.z+17.,o),10); U(d,max(9.-p.z,o),10);
  vec3 q=p-vec3(-1.75,0,0); float iz=clamp(floor((q.z+1.2)/3.6+.5),-3.,0.); q.z-=iz*3.6-1.2; float b=box(q-vec3(0,.60,0),vec3(1.62,.62,1.35),0.);
  if(b>.3) U(d,b,4); else if(b<d) { int k=gm; float x=desk(q); if(x<d) d=x; else gm=k; vec3 c=q; float s=sign(c.z); c.z=abs(c.z)-1.02; float j=sign(c.x); c.x=abs(c.x)-.74; c.xz*=rot((hash(vec2(iz*3.+s,j))-.5)*1.1); float cb=box(c-vec3(0,.56,.08),vec3(.34,.58,.36),0.); if(cb>.12) U(d,cb,7); else if(cb<d) { k=gm; x=task(c); if(x<d) d=x; else gm=k; } }
  if(p.y>2.7||d>3.05-p.y-.25) { vec3 l=vec3(p.x-1.,p.y-2.90,mod(p.z,3.)-1.5); U(d,box(l,vec3(.055,.03,1.34),.006),5); U(d,box(l+vec3(0,.031,0),vec3(.045,.004,1.33),.002),9); U(d,box(l+vec3(2.75,0,0),vec3(.055,.03,1.34),.006),5); U(d,box(l+vec3(2.75,.031,0),vec3(.045,.004,1.33),.002),9); }
  float sb=box(p-vec3(3.2,.44,-1.8),vec3(1.75,.46,2.12),0.); if(sb>.2) U(d,sb,7); else if(sb<d) { vec3 c=p-vec3(3.55,0,-1.8); U(d,box(c-vec3(.35,.20,0),vec3(.52,.13,1.6),.05),7); U(d,box(c-vec3(.80,.52,0),vec3(.12,.34,1.6),.07),7); U(d,box(vec3(c.x-.30,c.y-.40,abs(c.z)-.80),vec3(.46,.09,.77),.05),7);
  vec3 t=p-vec3(2.35,0,-1.8); U(d,cyl(t-vec3(0,.36,0),.42,.012,.008),4); U(d,cyl(t-vec3(0,.18,0),.02,.18,.002),5); U(d,cyl(t-vec3(0,.01,0),.22,.01,.006),5);
  U(d,box(p-vec3(3.0,.006,-1.8),vec3(1.5,.008,2.1),.004),13); }
  vec3 g=p-vec3(4.05,0,.75); U(d,cyl(g-vec3(0,.24,0),.21-.03*(.4-g.y),.24,.02),10);
  float lb=length(g-vec3(0,1.05,0))-.85; if(lb>.1) U(d,lb,11); else if(lb<d) { float a=atan(g.z,g.x); for(int i=0;i<3;i++){ float f=float(i),w=2.*PI/(7.-f),an=mod(a+f*.5+w*.5,w)-w*.5; float r=length(g.xz); vec2 v=vec2(r*cos(an),r*sin(an)); float H=.95-.12*f,s=clamp((g.y-.42)/H,0.,1.); float x=v.x-(.02+(.30+.16*f)*s*s); float wd=.055*sin(PI*clamp(s,.04,1.))+.004; float lf=length(max(abs(vec3(x,g.y-.42-H*.5,v.y))-vec3(.002,H*.5,wd),0.))-.004; U(d,lf*.55,11); } }
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.74,.74,.73),.75,0.,0.,0.,vec3(0),.5);
  if(m==1){ float w=.16,i=floor(p.x/w),l=1.6; float o=hash(vec2(i,2.)); float j=floor(p.z/l+o*3.); vec2 f=vec2(fract(p.x/w),fract(p.z/l+o*3.)); float v=fbm(vec2(p.x*22.+hash(vec2(i,j))*30.,p.z*1.6)); q.c=mix(vec3(.27,.195,.135),vec3(.42,.325,.235),v)*(.82+.32*hash(vec2(i,j))); if(min(f.x,1.-f.x)<.012||min(f.y,1.-f.y)<.0012) q.c*=.35; q.rough=.30; q.spec=1.1; }
  if(m==2){ q.c=vec3(.75); q.rough=1.; }
  if(m==3||m==5){ q.c=vec3(.035,.038,.043); q.rough=.4; }
  if(m==4){ q.c=vec3(.70,.69,.67); q.rough=.35; }
  if(m==6){ q.c=vec3(.01); q.coat=.5; q.spec=0.; float y=fract((p.y-.84)/.38); q.e=mix(vec3(.05,.15,.34),vec3(.12,.34,.58),y)*.9; }
  if(m==7){ q.c=p.x>2.2?vec3(.11,.19,.27):vec3(.10,.125,.16); q.c*=.8+.4*noise((p.xy+p.zz)*160.); q.rough=.95; q.spec=.2; }
  if(m==8){ float v=fbm(vec2(p.y*.8,p.z*7.+floor(p.z/1.2)*9.)*vec2(1.6,1.)); q.c=mix(vec3(.34,.215,.125),vec3(.50,.335,.20),v); q.rough=.5; }
  if(m==9) q.e=vec3(9.,7.4,5.6);
  if(m==11){ q.c=vec3(.045,.13,.045)*(.7+.6*noise(p.yz*20.)); q.rough=.45; }
  if(m==13){ q.c=mix(vec3(.40,.39,.37),vec3(.50,.49,.47),noise(p.xz*120.)); q.rough=1.; q.spec=.1; }
  return q;
}
