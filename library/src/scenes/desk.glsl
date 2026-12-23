// spp 200
// exposure 1.1
// denoise 2.0
// edge .12
#define EPS .0006
#define TMAX 120.
#define SUN normalize(vec3(-.80,.36,-.30))
#define SUNR .02
#define SUNC vec3(6.5,4.6,2.9)
#define LIGHTS 1
#define BOUNCES 6
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(.1,4.1,11.6); ta=vec3(.1,1.45,-1.); fl=2.15; ap=.09; fd=10.9; sh=vec2(0); }
vec3 env(vec3 d){ return farCity(d+vec3(0,.02,0),sky(d,SUN)*1.3,vec3(.34,.42,.54)); }
void light(int i,out vec3 c,out vec3 u,out vec3 v,out vec3 e){ c=vec3(-26.,9.,-14.); u=vec3(0,0,26.); v=vec3(0,10.4,0); e=vec3(-3.); }
// unit: 1 dm. 1 desk, 2 book cloth, 3 paper, 4 pen metal, 5 cup, 6 coffee, 7 wall, 8 frame, 9 aluminium, 10 screen, 11 brass, 12 shade, 13 accent
float map(vec3 p){
  float d=1e9; U(d,box(p-vec3(0,-.2,-1.),vec3(16.,.2,8.),.06),1); float o=-26.6-p.x; U(d,max(p.z+26.,o),7); U(d,max(p.y+7.2,o),7); U(d,30.-p.x,7); U(d,max(24.-p.y,o),7); U(d,max(30.-p.z,o),7);
  float f=max(abs(p.x+26.)-.4,min(abs(mod(p.z,8.)-4.)-.18,min(abs(p.y+1.5)-.4,abs(p.y-19.)-.5))); U(d,f,8); U(d,max(abs(p.x+26.)-.3,p.y+1.5),7);
  float bb=box(p-vec3(-2.2,.17,1.9),vec3(2.1,.24,2.6),0.); if(bb>.3) U(d,bb,2); else if(bb<d) { vec3 b=p-vec3(-2.1,.10,1.9); b.xz*=rot(.24); U(d,max(box(b,vec3(1.08,.10,1.52),.03),-box(b-vec3(.12,0,0),vec3(1.08,.075,1.7),.0)),2); U(d,box(b-vec3(-.02,0,0),vec3(1.06,.074,1.47),.01),3); U(d,box(b-vec3(.74,0,0),vec3(.04,.108,1.54),.008),13);
  vec3 n=p-vec3(-1.95,.225,1.6); n.xz*=rot(.86); U(d,cap(n,vec3(-.62,0,0),vec3(.60,0,0),.045),4); U(d,cap(n,vec3(.60,0,0),vec3(.74,0,0),.026),11); U(d,box(n-vec3(-.45,.05,0),vec3(.22,.010,.014),.006),11); }
  float cb=box(p-vec3(1.40,.49,2.2),vec3(.85,.52,.85),0.); if(cb>.3) U(d,cb,5); else if(cb<d) { vec3 c=p-vec3(1.35,0,2.2); float r=length(c.xz); float R=.40-.05*exp(-c.y*5.); float cu=ext(r-R,c.y-.47,.44,.03); cu=smax(cu,-ext(r-R+.045,c.y-.60,.52,.03),.02); U(d,cu*.9,5); U(d,ext(r-R+.04,c.y-.74,.012,.002),6);
  vec3 h=c; h.xz*=rot(-.6); h-=vec3(.44,.50,0); float hd=length(vec2(length(h.xy*vec2(1.,.85))-.21,h.z))-.045; U(d,max(hd,-(r-R+.01)),5);
  U(d,ext(r-.66+.0,c.y-.035-.05*smoothstep(.35,.66,r),.022,.015)*.9,5); }
  float lb=box(p-vec3(4.1,1.2,-1.9),vec3(2.4,1.3,2.4),0.); if(lb>.3) U(d,lb,9); else if(lb<d) { vec3 l=p-vec3(4.1,0,-1.5); l.xz*=rot(.42); U(d,box(l-vec3(0,.055,0),vec3(1.75,.05,1.22),.04),9); vec3 s=l-vec3(0,.10,-1.2); s.yz*=rot(-.28); U(d,box(s-vec3(0,1.12,0),vec3(1.75,1.12,.035),.03),9); U(d,box(s-vec3(0,1.13,.034),vec3(1.70,1.07,.006),.004),10); U(d,box(l-vec3(0,.10,-.25),vec3(1.5,.012,.52),.01),10); }
  float ab=box(p-vec3(-5.6,2.6,-3.1),vec3(2.4,2.7,1.6),0.); if(ab>.3) U(d,ab,11); else if(ab<d) { vec3 a=p-vec3(-6.3,0,-3.4); U(d,cyl(a-vec3(0,.10,0),.85,.09,.05),11); U(d,cap(a,vec3(0,.1,0),vec3(0,4.6,0),.05),11); U(d,cap(a,vec3(0,4.6,0),vec3(1.6,5.0,.3),.045),11); vec3 w=a-vec3(1.6,4.65,.3); float co=length(w.xz)-.62+.55*(w.y); U(d,max(max(co*.85,abs(w.y)-.42),-(length(w.xz)-.57+.55*w.y)*.85),12);
  vec3 k=p-vec3(-4.6,0,-3.); for(int i=0;i<3;i++){ float g=float(i); vec3 q=k-vec3(.05*g,.15+.29*g,.06*sin(g*4.)); q.xz*=rot(.10*sin(g*7.)+.1); U(d,box(q,vec3(1.10-.07*g,.14,.78),.02),i==1?13:2); } }
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.62,.62,.61),.8,0.,0.,0.,vec3(0),.5);
  if(m==1){ float v=fbm(vec2(p.x*.55,p.z*4.+noise(p.xz*.5)*3.)); float w=fbm(vec2(p.x*1.2,p.z*22.)); q.c=mix(vec3(.22,.145,.095),vec3(.40,.285,.19),v*.7+w*.3); q.rough=.32; q.spec=1.; }
  if(m==2){ q.c=vec3(.035,.060,.105)*(.85+.3*noise(p.xz*46.)); q.rough=.7; }
  if(m==3) q.c=vec3(.84,.81,.75)*(.85+.15*step(.4,fract(p.y*48.)));
  if(m==4){ q.c=vec3(.02,.022,.026); q.coat=1.; q.rough=.2; }
  if(m==5){ q.c=vec3(.80,.79,.76); q.rough=.25; q.coat=.8; }
  if(m==6){ q.c=vec3(.055,.022,.010); q.coat=1.; }
  if(m==8){ q.c=vec3(.05); q.rough=.4; }
  if(m==9){ q.c=vec3(.80,.81,.83); q.metal=1.; q.rough=.32; }
  if(m==10){ q.c=vec3(.012); q.coat=.5; q.spec=0.; if(p.y>.3){ q.e=mix(vec3(.05,.13,.30),vec3(.20,.42,.66),clamp(p.y*.42,0.,1.))*.9; } }
  if(m==11){ q.c=vec3(.88,.62,.32); q.metal=1.; q.rough=.24; }
  if(m==12){ q.c=vec3(.05,.07,.10); q.rough=.35; }
  if(m==13){ q.c=vec3(.52,.24,.09); q.rough=.6; }
  return q;
}
