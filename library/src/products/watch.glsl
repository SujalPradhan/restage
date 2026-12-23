// exposure 1.0
// denoise .6
void camera(out vec3 ro,out vec3 ta,out float fl,out float ap,out float fd,out vec2 sh){ ro=vec3(-3.5,1.9,6.8); ta=vec3(.02,-.02,-.42); fl=7.23; ap=0.; fd=1.; sh=vec2(0.089,0.065); }
// 1 case, 2 polished, 3 dial, 4 crystal, 5 hands and markers, 6 strap, 7 stitches, 8 accent, 9 subdial ring
float sell(vec2 p,vec2 r,float k){ p=abs(p)+1e-4; vec2 u=pow(p/r,vec2(k)); float f=pow(u.x+u.y,1./k); return (f-1.)/length(pow(f,1.-k)*u/p); }
float hand(vec2 p,float a,float b,float l,float w){ p*=rot(a); return box2(p-vec2(0,(l-b)*.5),vec2(w*(1.-.35*clamp(p.y/l,0.,1.)),(l+b)*.5),.006); }
float map(vec3 p){
  float d=1e9,r=length(p.xy),a=atan(p.x,p.y);
  float cs=ext(r-.70,p.z,.125,.05);
  vec3 q=vec3(abs(p.x),abs(p.y),p.z);
  vec3 l=q-vec3(.405,.69,-.075); l.yz*=rot(.62); float lug=box(l,vec3(.050,.215,.070),.032);
  cs=smin(cs,lug,.05);
  cs=max(cs,-ext(r-.565,p.z-.12,.09,.004));
  U(d,cs,1);
  float be=length(max(abs(vec2(r-.622,p.z-.128))-vec2(.012,.004),0.))-.034; U(d,be,2);
  U(d,ext(r-.567,p.z-.03,.012,.002),3);
  float re=length(vec2(r-.565,p.z-.075))-.022; U(d,re,2);
  U(d,ext(r-.585,p.z-.142,.006,.003),4);
  float k=PI/6.,aa=mod(a+k*.5,k)-k*.5; int h=int(mod(floor((a+k*.5)/k)+12.,12.)); vec2 m=vec2(sin(aa),cos(aa))*r;
  float len=h%3==0?.062:.045,wd=h%3==0?.017:.011; float mk=box(vec3(m.x,m.y-.47,p.z-.05),vec3(wd,len,.010),.004);
  if(h!=6) U(d,mk,5);
  float k2=PI/30.,a2=mod(a+k2*.5,k2)-k2*.5; vec2 m2=vec2(sin(a2),cos(a2))*r; U(d,box(vec3(m2.x,m2.y-.535,p.z-.043),vec3(.0028,.011,.002),.001),5);
  vec2 s=p.xy+vec2(0,.27); float sr=length(s);
  U(d,max(abs(sr-.135)-.005,abs(p.z-.043)-.004),9);
  float sa=atan(s.x,s.y),k3=PI/6.; sa=mod(sa+k3*.5,k3)-k3*.5; U(d,box(vec3(vec2(sin(sa),cos(sa))*sr-vec2(0,.112),p.z-.043),vec3(.0025,.010,.002),.001),5);
  U(d,max(hand(s,.9,.02,.10,.005),abs(p.z-.05)-.003),8);
  U(d,max(hand(p.xy,-.977,.07,.30,.021),abs(p.z-.068)-.006),5);
  U(d,max(hand(p.xy,.855,.08,.45,.015),abs(p.z-.082)-.006),5);
  U(d,max(hand(p.xy,2.75,.13,.48,.0045),abs(p.z-.096)-.003),8);
  U(d,ext(r-.024,p.z-.088,.016,.004),2);
  vec3 c=p-vec3(.80,0,0); float ca=atan(c.y,c.z); U(d,ext(length(c.yz)-.088-.004*cos(ca*28.),c.x,.055,.012)*.8,1);
  U(d,ext(length(c.yz)-.045,c.x+.075,.05,.004),1);
  vec3 b=p-vec3(0,0,-.825); float e=sell(b.yz,vec2(1.0,.88),b.z>0.?2.9:2.2); float tw=smoothstep(.25,-.9,b.z);
  float w=mix(.340,.30,tw); float th=mix(.050,.030,tw); float st=length(max(abs(vec2(e,p.x))-vec2(th-.022,w-.022),0.))-.022;
  if(p.z>-.45) st=max(st,.64-r);
  float ang=atan(b.y,b.z)*20.; float g=length(vec2(abs(p.x)-(w-.045),e-th)); st+=.006*smoothstep(.014,0.,g);
  U(d,st*.75,6);
  vec2 sg=vec2(abs(p.x)-(w-.045),e-th-.001); float seg=abs(fract(ang)-.5)-.33; float t=length(max(vec3(abs(sg)-vec2(.001),seg*.045),0.))-.006;
  if(p.z<-.12&&r>.76||p.z<-.45) U(d,t*.7,7);
  U(d,length(vec2(q.y-.80,p.z+.175))-.02+step(.40,q.x)+step(q.x,.36),2);
  return d;
}
Mat surface(int m,vec3 p,inout vec3 n){
  Mat q=Mat(vec3(.80,.81,.83),.24,1.,0.,0.,vec3(0),1.);
  float r=length(p.xy);
  if(m==1&&abs(n.z)<.6) n=normalize(n+.02*vec3(0,0,sin(p.z*1500.)));
  if(m==2){ q.rough=.07; q.c=vec3(.86,.87,.89); }
  if(m==3){ float a=atan(p.x,p.y); q.metal=1.; q.rough=.30; q.c=mix(vec3(.035,.12,.30),vec3(.012,.035,.10),smoothstep(.1,.56,r)); vec2 s=p.xy+vec2(0,.27); vec3 t=normalize(vec3(p.y,-p.x,0)+1e-5);
    if(length(s)<.13){ q.c*=.65; float x=length(s); n=normalize(n+vec3(s/x,0)*.06*sin(x*900.)); } else n=normalize(n+t*.10*(noise(vec2(a*110.,0))-.5)+t*.05*(noise(vec2(a*320.,3.))-.5)); }
  if(m==4){ q.metal=0.; q.glass=.55; q.c=vec3(.99); q.e=vec3(.016,0,0); }
  if(m==5){ q.rough=.10; q.c=vec3(.92,.92,.93); }
  if(m==6){ q.metal=0.; q.c=vec3(.035,.055,.095); q.rough=.5; q.spec=.8; vec2 u=vec2(p.x*60.,atan(p.y,p.z+.86)*52.); vec2 g=vec2(noise(u)-noise(u+vec2(.4,0)),noise(u)-noise(u+vec2(0,.4))); n=normalize(n+.20*vec3(g.x,g.y,0)); }
  if(m==7){ q.metal=0.; q.c=vec3(.55,.60,.68); q.rough=.8; }
  if(m==8){ q.metal=0.; q.c=vec3(.95,.16,.05); q.rough=.35; q.coat=.6; }
  if(m==9) q.rough=.12;
  return q;
}
