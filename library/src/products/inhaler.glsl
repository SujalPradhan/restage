// exposure 1.0
// denoise .6
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(2.6,1.7,7.6); ta=vec3(.26,.06,0); fl=6.12; ap=0.; fd=1.; sh=vec2(0.065,0.119); }
// 1 body, 2 teal grip, 3 canister, 4 bore, 5 display, 6 lit dots, 7 button ring
vec3 tb(vec3 p){ p.xy*=rot(-.10); return p; }
float map(vec3 p){
  p=tb(p);
  float d=1e9;
  float tp=.03*(p.y-.1); float bd=ext(box2(p.xz,vec2(.40+tp,.36+tp),.30),p.y-.02,.96,.09);
  vec3 q=p-vec3(.62,-.68,0); q.xy*=rot(.13);
  float o=box2(q.yz,vec2(.255+.02*q.x,.335-.02*q.x),.245); float mp=ext(o,q.x,.50,.035);
  float bo=smin(bd,mp,.20);
  bo=max(bo,-ext(o+.048,q.x-.30,.42,.01));
  bo=max(bo,-ext(length(p.xz)-.315,p.y-.95,.25,.02));
  float gy=p.y+.42; bo=smax(bo,-(abs(gy)-.006+step(.62,p.x)),.012);
  U(d,bo*.9,1);
  U(d,ext(o+.055,q.x+.18,.03,.004),4);
  float cn=ext(length(p.xz)-.285,p.y-1.05,.36,.07); U(d,cn,3);
  U(d,length(vec2(length(p.xz)-.287,p.y-1.11))-.010,3);
  vec3 s=p-vec3(-.02,.38,.365+.03*(p.y-.1)); U(d,ext(box2(s.xy,vec2(.135,.27),.135),s.z,.012,.008),5);
  vec2 g=s.xy-vec2(0,-.02); float an=atan(g.x,g.y),k=PI/8.,aa=mod(an+k*.5,k)-k*.5; float rr=length(g); vec2 dt=vec2(sin(aa),cos(aa))*rr-vec2(0,.082); U(d,max(length(dt)-.0095,abs(s.z-.0125)-.0008),6);
  U(d,max(length(vec2(s.x,(s.y-.17)))-.014,abs(s.z-.0125)-.0008),7);
  float ri=ext(box2(p.xz,vec2(.408+tp,.368+tp),.305),p.y+.93,.055,.03); U(d,smax(ri,p.x-.62,.01),2);
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.84,.86,.87),.32,0.,.7,0.,vec3(0),.5);
  vec3 b=tb(p); if(m==1&&b.y+.42<.02*step(b.x,.62)+step(.62,b.x)){ q.c=vec3(.015,.36,.33); q.rough=.35; }
  if(m==2){ q.c=vec3(.80,.82,.83); q.rough=.4; q.coat=.4; }
  if(m==3){ q.c=vec3(.84,.85,.87); q.metal=1.; q.rough=.20; q.coat=0.; }
  if(m==4){ q.c=vec3(.03,.10,.10); q.coat=0.; }
  if(m==5){ q.c=vec3(.010,.016,.022); q.coat=1.; q.spec=0.; }
  if(m==6){ vec3 s=tb(p)-vec3(-.02,.36,0); float a=atan(s.x,s.y); q.c=vec3(.01); q.coat=0.; q.e=(a<0.&&a>-1.3)?vec3(.06,.09,.10):vec3(.10,1.5,1.25); }
  if(m==7){ q.c=vec3(.01); q.coat=0.; q.e=vec3(1.5,.75,.25); }
  return q;
}
