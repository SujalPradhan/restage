// exposure 1.0
// denoise .6
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(-4.3,3.0,8.0); ta=vec3(.17,.60,-.20); fl=4.60; ap=0.; fd=1.; sh=vec2(-0.014,0.056); }
// 1 aluminium, 2 keys, 3 key well, 4 trackpad, 5 bezel, 6 display, 7 hinge, 8 feet
const float A=.30;
vec3 lid(vec3 p){ p-=vec3(0,.045,-1.09); p.yz*=rot(-A); return p; }
float map(vec3 p){
  float d=1e9;
  float b=ext(box2(p.xz,vec2(1.62,1.12),.12),p.y,.042,.018);
  b=max(b,-box(p-vec3(0,.05,-1.12),vec3(1.32,.05,.05),.01));
  float well=ext(box2(p.xz-vec2(0,-.38),vec2(1.405,.535),.035),p.y-.044,.022,.002); b=max(b,-well);
  float tp=box2(p.xz-vec2(0,.65),vec2(.56,.36),.035); b=max(b,-max(abs(tp)-.005,abs(p.y-.042)-.008));
  float notch=length(vec3(p.x*.22,p.y-.066,p.z-1.135))-.045; b=smax(b,-notch,.01);
  U(d,b,1);
  U(d,ext(box2(p.xz-vec2(0,-.38),vec2(1.40,.53),.03),p.y-.021,.004,.001),3);
  vec2 k=p.xz-vec2(0,-.38); vec2 pt=vec2(.1995,.176); float rw=clamp(floor(k.y/pt.y+3.),0.,5.); float cy=k.y-(rw-2.5)*pt.y;
  float hw=.080,cx,cl=floor(k.x/pt.x+7.);
  if(rw==5.&&cl>=4.&&cl<=8.){ cx=k.x+.5*pt.x; hw=2.5*pt.x-.0135; }
  else { cl=clamp(cl,0.,13.); cx=k.x-(cl-6.5)*pt.x; }
  float kh=ext(box2(vec2(cx,cy),vec2(hw,.070),.018),p.y-.036,.012,.005); U(d,kh*.8,2);
  vec3 q=lid(p);
  float l=ext(box2(q.xy-vec2(0,1.07),vec2(1.62,1.06),.10),q.z,.022,.012); U(d,l,1);
  U(d,ext(box2(q.xy-vec2(0,1.07),vec2(1.605,1.045),.085),q.z-.0215,.003,.001),5);
  U(d,ext(box2(q.xy-vec2(0,1.085),vec2(1.545,.975),.03),q.z-.0247,.0008,.0002),6);
  vec3 h=p-vec3(0,.035,-1.095); U(d,ext(length(h.yz)-.034,h.x,1.28,.004),7);
  vec3 f=p; f.xz=abs(f.xz)-vec2(1.35,.9); U(d,cyl(f+vec3(0,.05,0),.08,.012,.004),8);
  return d;
}
vec3 wall(vec2 u){
  vec3 c=mix(vec3(.02,.045,.16),vec3(.05,.16,.42),u.y);
  for(int i=5;i>=0;i--){ float f=float(i); float y=.18+.115*f+.13*sin(u.x*(2.1+.23*f)+f*.8+.6)+.05*sin(u.x*5.1+f*1.7);
    vec3 k=mix(vec3(1.,.30,.14),mix(vec3(.75,.16,.42),vec3(.10,.22,.70),clamp((f-1.5)/3.,0.,1.)),clamp(f/2.,0.,1.)); float e=u.y-y;
    c=mix(c,k*(.35+.75*exp(-max(-e,0.)*7.)),smoothstep(.003,-.003,e)*(.96-.05*f)); }
  return c;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.80,.81,.83),.34,1.,0.,0.,vec3(0),1.);
  if(m==1){ vec2 g=vec2(fract((p.x)*46.),fract(p.z*46.))-.5; float sx=abs(abs(p.x)-1.505); if(p.y>.035&&p.y<.05&&p.z<.13&&p.z>-.89&&sx<.052&&length(g)<.26){ q.c=vec3(.03); q.metal=0.; } }
  if(m==2){ q.metal=0.; q.c=vec3(.022,.024,.028); q.rough=.5; }
  if(m==3){ q.metal=0.; q.c=vec3(.015); q.rough=.6; }
  if(m==5){ q.metal=0.; q.c=vec3(.006); q.rough=.2; q.coat=.8; q.spec=0.; }
  if(m==6){ vec3 l=lid(p); vec2 u=(l.xy-vec2(0,1.085))/vec2(1.545,.975)*.5+.5; q.metal=0.; q.c=vec3(.004); q.spec=0.; q.coat=.6; q.e=wall(u)*1.5; }
  if(m==7){ q.c=vec3(.12); q.rough=.3; }
  if(m==8){ q.metal=0.; q.c=vec3(.02); }
  return q;
}
