// exposure 1.0
// denoise .6
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(-2.6,5.4,6.0); ta=vec3(0,-.04,.0); fl=7.07; ap=0.; fd=1.; sh=vec2(-0.061,-0.148); }
// 1 adhesive, 2 pod, 3 light ring, 4 button, 5 electrode, 6 pod base, 7 liner
vec3 bd(vec3 p){ p.xz*=rot(.42); p.y+=.085*p.x*p.x; return p; }
float out2(vec2 p){ p.x=abs(p.x); return smin(length(p)-.60,length(p-vec2(1.02,0))-.40,.62); }
float map(vec3 p){
  p=bd(p); float d=1e9;
  float o=out2(p.xz); float a=ext(o,p.y,.020,.014);
  a-=.010*smoothstep(-.035,-.10,o); a+=.004*smoothstep(.010,0.,abs(o+.055));
  vec2 e=vec2(abs(p.x)-1.04,p.z); float er=length(e); a-=.018*smoothstep(.22,.17,er); a+=.006*smoothstep(.012,0.,abs(er-.115));
  U(d,a*.85,1);
  U(d,ext(o-.030,p.y+.022,.006,.004),7);
  U(d,max(length(e)-.052,abs(p.y-.046)-.010),5);
  float po=box2(p.xz,vec2(.50,.40),.38);
  U(d,ext(po-.018,p.y-.045,.030,.012),6);
  float h=.155-.10*dot(p.xz,p.xz); float pd=ext(po,p.y-.06,h,.085); pd=smax(pd,-(length(vec3(p.x+.0,(p.y-.62),p.z))-.44),.02); U(d,pd*.9,2);
  float r=length(p.xz); U(d,max(abs(r-.225)-.010,abs(p.y-.06-h)-.003)*.8,3);
  U(d,ext(r-.012,p.y-.186,.006,.003),4);
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  vec3 b=bd(p);
  Mat q=Mat(vec3(.80,.81,.82),.25,0.,.9,0.,vec3(0),.5);
  if(m==1){ q.c=vec3(.15,.40,.42); q.rough=.7; q.coat=0.; vec2 u=b.xz*95.; vec2 g=vec2(sin(u.x+u.y)*cos(u.x-u.y),sin(u.y-u.x)*cos(u.x+u.y)); n=normalize(n+.10*vec3(g.x,0,g.y)); mat2 k=mat2(.707,-.707,.707,.707); vec2 h=b.xz*k*17.,o=(floor(h)+.5)/17.*transpose(k); if(out2(o)<-.12&&length(vec2(abs(o.x)-1.04,o.y))>.27&&length(fract(h)-.5)<.13) q.c*=.45; }
  if(m==3){ q.c=vec3(.02); q.coat=0.; q.e=vec3(.04,1.15,.95); }
  if(m==4){ q.c=vec3(.02); q.e=vec3(.04,1.15,.95); q.coat=0.; }
  if(m==5){ q.c=vec3(.72,.54,.30); q.metal=1.; q.coat=0.; q.rough=.25; }
  if(m==6){ q.c=vec3(.02,.30,.28); q.rough=.35; q.coat=.4; }
  if(m==7){ q.c=vec3(.70,.78,.78); q.rough=.5; q.coat=.3; }
  return q;
}
