// spp 500
// exposure 1.1
#define FOG
#define EPS .002
#define TMAX 400.
#define SUN normalize(vec3(.62,.16,-.75))
#define SUNR .02
#define SUNC vec3(4.4,2.7,1.5)
#define STEPS 360
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(-15.,3.2,31.); ta=vec3(9.,10.5,-30.); fl=1.35; ap=0.; fd=1.; sh=vec2(0); }
vec3 env(vec3 d){ vec3 c=sky(d,SUN); float a=atan(d.x,-d.z); float h=.018+.030*fbm(vec2(a*3.+4.,1.))+.012*fbm(vec2(a*14.,3.)); if(d.y<h&&d.y>-.02) c=mix(c,vec3(.34,.42,.56),.42); return c; }
float fog(vec3 o,vec3 d,float t,out vec3 c){ float f=exp(-t*.0042); c=(1.-f)*sky(normalize(vec3(d.x,.07,d.z)),SUN); return f; }
// 1 water, 2 concrete, 3 cable, 4 steel, 5 lamp
float map(vec3 p){
  float d=1e9; U(d,p.y,1);
  vec3 q=p-vec3(0,6.,0);
  U(d,box(q,vec3(2.5,.28,300.),.10),2); U(d,box(q+vec3(0,.55,0),vec3(1.3,.45,300.),.25),2); U(d,box(vec3(abs(q.x)-2.35,q.y-.62,q.z),vec3(.03,.03,300.),.01),4); U(d,box(vec3(abs(q.x)-2.35,q.y-.45,mod(q.z,1.2)-.6),vec3(.025,.2,.03),.005),4);
  float P=84.,z=mod(q.z+P*.5+24.,P)-P*.5; float az=abs(z);
  float y=p.y; float sp=mix(3.3,.42,smoothstep(6.,27.,y)); vec3 t=vec3(abs(p.x)-sp,y-17.,z); float w=mix(.95,.60,y/34.); float py=box(t,vec3(w*.62,17.5,w),.18); U(d,py*.92,2);
  U(d,box(vec3(p.x,y-4.6,z),vec3(3.4,.6,.85),.15),2); U(d,box(vec3(p.x,y-.4,z),vec3(5.,1.3,3.),.7),2);
  float s=.74,cs=cos(atan(s)); float h=(y-6.3)+az*s; float n=clamp(floor(h/2.05+.5),4.,13.); float hc=n*2.05; vec2 e=vec2(h-hc,0.)*cs; float xs=mix(2.2,mix(3.3,.42,smoothstep(6.,27.,hc+6.3)),clamp(1.-az/(hc/s),0.,1.));
  float cb=length(vec2(e.x,abs(p.x)-xs))-.055; cb=max(cb,max(6.2-y,az-hc/s)); U(d,cb*.8,3);
  vec3 l=vec3(abs(q.x)-2.2,q.y-1.5,mod(q.z,9.)-4.5); U(d,cap(l,vec3(0,-1.3,0),vec3(0,1.2,0),.035),4); U(d,box(l-vec3(-.35,1.2,0),vec3(.36,.03,.05),.01),4); U(d,box(l-vec3(-.55,1.165,0),vec3(.14,.012,.04),.004),5);
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.62,.61,.60),.7,0.,0.,0.,vec3(0),.6);
  if(m==1){ vec2 u=p.xz; float e=.05; float a=1./(1.+.0010*dot(p-vec3(-15.,0,31.),p-vec3(-15.,0,31.))); vec2 g=vec2(0); for(int i=0;i<3;i++){ float f=float(i),k=.55*pow(2.3,f); vec2 v=u*k*vec2(.7,1.3)+f*7.; g+=vec2(noise(v+vec2(e,0))-noise(v-vec2(e,0)),noise(v+vec2(0,e))-noise(v-vec2(0,e)))/(2.*e)*.030; } n=normalize(vec3(g.x*(.3+a),1.,g.y*(.3+a))); q.c=vec3(.012,.035,.055); q.rough=.10; q.spec=1.; }
  if(m==2) q.c*=.88+.16*fbm(p.zy*.6+p.x);
  if(m==3){ q.c=vec3(.80,.80,.79); q.rough=.4; }
  if(m==4){ q.c=vec3(.25,.27,.30); q.rough=.5; }
  if(m==5) q.e=vec3(6.,4.2,2.2);
  return q;
}
