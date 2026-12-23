// exposure 1.0
// denoise .6
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(-4.6,1.35,6.6); ta=vec3(0,-.12,0); fl=5.67; ap=0.; fd=1.; sh=vec2(-0.041,0.022); }
// 1 shell, 2 cushion, 3 metal, 4 band pad, 5 mesh, 6 accent
float cup(vec3 p){
  p.x=abs(p.x); p-=vec3(.98,-.62,0); p.xy*=rot(.09); p.xz*=rot(-.10);
  float d=1e9;
  vec2 q=vec2(p.y*.86,p.z); float r=length(q);
  float sh=ext(r-.52,p.x-.16,.13,.10); sh=smax(sh,-(length(vec2(r-.522,p.x-.09))-.012),.008);
  U(d,sh,1);
  U(d,ext(r-.405,p.x-.285+.05*max(r-.31,0.),.022,.014),3);
  U(d,ext(r-.31,p.x-.302,.012,.010),1);
  U(d,length(vec2(r-.418,p.x-.292))-.008,6);
  float a=atan(p.z,p.y);
  vec2 c=vec2(r-.385,(p.x+.075)*.9); float cu=length(max(abs(c)-vec2(.075,.045),0.))-.075; cu+=.004*smoothstep(.012,0.,abs(c.x-.02))*step(c.y,0.)+.0008*sin(a*23.+3.*sin(a*7.))*smoothstep(.0,.09,-c.x);
  U(d,cu*.9,2);
  U(d,ext(r-.33,p.x+.02,.03,.01),5);
  return d;
}
float map(vec3 p){
  float d=cup(p);
  vec3 q=p; q.x=abs(q.x);
  vec2 e=vec2(q.x,q.y-.02); float yy=max(e.y,0.);
  float R=length(vec2(e.x,yy*.94)),below=min(e.y,0.);
  float rad=R-(1.10+.03*smoothstep(0.,-.4,below));
  float w=mix(.085,.165,smoothstep(.15,.95,e.y));
  float band=length(max(abs(vec2(rad,q.z))-vec2(.012,w-.02),0.))-.022;
  U(d,smax(band,-(e.y+.18),.03)*.9,1);
  float pw=w-.012,puff=.045*sqrt(max(0.,1.-pow(q.z/(pw+.02),2.)));
  float pad=length(max(abs(vec2(rad+.052,q.z))-vec2(.012+puff*.35,pw-.045),0.))-.042;
  U(d,smax(pad,-(e.y-.42),.05)*.85,4);
  U(d,length(max(abs(vec3(q.x-1.128,q.y+.17,q.z))-vec3(.004,.24,.045),0.))-.012,3);
  vec3 y=q-vec3(1.13,-.62,0); y.xy*=rot(.09); float yr=length(vec2(y.y*.86,y.z));
  float fork=length(max(abs(vec2(yr-.575,y.x+.02))-vec2(.006,.035),0.))-.014; U(d,smax(fork,-(y.y+.02),.03),3);
  vec3 b=y; b.z=abs(b.z)-.565; U(d,ext(length(b.xy+vec2(.02,0))-.05,b.z,.03,.01),6);
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.70,.655,.59),.42,0.,0.,0.,vec3(0),1.);
  if(m==1){ q.rough=.38; q.coat=.25; }
  if(m==2||m==4){ q.c=vec3(.30,.165,.095); q.rough=.5; vec2 u=p.yz*70.+p.x*50.; vec2 g=vec2(noise(u)-noise(u+vec2(.35,0)),noise(u)-noise(u+vec2(0,.35))); n=normalize(n+.16*vec3(g.x,g.y,-g.x)); }
  if(m==3){ q.c=vec3(.86,.80,.72); q.metal=1.; q.rough=.26; vec2 c=vec2((p.y+.62)*.86,p.z); float r=length(c); n=normalize(n+vec3(0,c/max(r,.01))*(.035*sin(r*700.)+.05*sin(atan(c.x,c.y)*2.))); }
  if(m==5){ q.c=vec3(.03); q.rough=.8; if(length(fract(p.yz*34.)-.5)<.3) q.c=vec3(.004); }
  if(m==6){ q.c=vec3(.95,.30,.12); q.metal=1.; q.rough=.22; }
  return q;
}
