// exposure 1.0
// denoise .6
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(-3.4,3.0,7.4); ta=vec3(0,.02,0); fl=6.20; ap=0.; fd=1.; sh=vec2(-0.000,-0.056); }
// 1 knit, 2 aluminium, 3 glass top, 4 light ring, 5 rubber, 6 strap, 7 buttons
vec2 wv(vec3 p){ return vec2(atan(p.x,p.z)*132./PI,p.y*64.); }
float knit(vec2 u){ vec2 c=floor(u),f=fract(u)-.5; float s=mod(c.x+c.y,2.)<.5?1.:-1.; f=s>0.?f:f.yx; return sqrt(max(0.,.25-f.y*f.y))*(.75+.5*(.25-f.x*f.x)*4.)*.9; }
float map(vec3 p){
  float d=1e9,r=length(p.xz);
  float R=.80-.05*pow(abs(p.y/1.12),3.);
  float b=ext(r-R,p.y,1.06,.10);
  if(b<.02) b-=.0065*knit(wv(p)); else b-=.003;
  U(d,b*.8,1);
  U(d,ext(abs(r-.70)-.032,p.y-1.055,.045,.018),2);
  U(d,ext(r-.675,p.y-1.035,.03,.008),3);
  U(d,max(abs(r-.60)-.007,abs(p.y-1.066)-.0015),4);
  U(d,ext(r-.70,p.y+1.10,.05,.02),5);
  U(d,ext(r-.735,p.y+1.055,.014,.006),2);
  vec3 q=p; q.xz*=rot(.42); q-=vec3(-.785,-.62,0); U(d,box(q,vec3(.055,.13,.012),.008),6); U(d,box(vec3(q.x+.02,abs(q.y)-.105,q.z),vec3(.03,.003,.0135),.002),7);
  vec3 a=p-vec3(0,1.068,0); vec2 s=abs(a.xz); float ic=min(box2(s-vec2(0,0),vec2(.075,.011),.01),1e3);
  float pl=min(box2(a.xz-vec2(.30,0),vec2(.05,.008),.008),box2(a.xz-vec2(.30,0),vec2(.008,.05),.008)),mi=box2(a.xz+vec2(.30,0),vec2(.05,.008),.008);
  float o=abs(length(a.xz)-.075)-.009; U(d,max(min(min(pl,mi),o),abs(a.y)-.0015),7);
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.05),.6,0.,0.,0.,vec3(0),.6);
  if(m==1){ vec2 u=wv(p),c=floor(u); float s=mod(c.x+c.y,2.),h=hash(c); q.c=mix(vec3(.050,.075,.120),vec3(.085,.12,.18),s*.45+h*.35); q.rough=.75; q.spec=.4; }
  if(m==2){ q.c=vec3(.90,.89,.87); q.metal=1.; q.rough=.22; }
  if(m==3){ q.c=vec3(.012,.014,.018); q.rough=.12; q.coat=1.; q.spec=0.; }
  if(m==4){ q.c=vec3(0); q.e=vec3(3.2,.75,.32); }
  if(m==5){ q.c=vec3(.02); q.rough=.7; }
  if(m==6){ q.c=vec3(.75,.14,.055); q.rough=.55; }
  if(m==7){ q.c=vec3(.75); q.rough=.5; }
  return q;
}
