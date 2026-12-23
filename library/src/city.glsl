#define CS 2.6
float tall(vec2 c){ float r=length((c-CENTER)*vec2(.75,1.)); float h=hash(c+3.1); return .7+1.7*h*h+8.5*pow(h,1.5)*exp(-r*r*.022)+8.*step(.80,hash(c+8.7))*exp(-r*r*.03); }
float city(vec3 p){
  vec2 c=floor(p.xz/CS),q=p.xz-(c+.5)*CS; float h=tall(c),k=hash(c+5.5); vec2 w=CS*vec2(.27+.10*hash(c+1.3),.27+.10*hash(c+2.9));
  float low=k<.45?h*.72:h; float d=box(vec3(q.x,p.y-low*.5,q.y),vec3(w.x,low*.5,w.y),k>.8?.28:.015);
  if(k<.45) d=min(d,box(vec3(q.x,p.y-h*.5,q.y),vec3(w*.68,h*.5).xzy,.015));
  else d=min(d,box(vec3(q.x+.1,p.y-h-.05,q.y),vec3(w*.4,.12).xzy,.01));
  if(h>9.&&k>.45) d=min(d,max(length(q)-.035*clamp(1.6-(p.y-h)*.5,.2,1.),p.y-h-2.4));
  float e=CS*.5-max(abs(q.x),abs(q.y));
  return min(d,e+CS*.10);
}
vec4 facade(vec3 p,vec3 n,out vec2 id){
  vec2 c=floor(p.xz/CS); float k=hash(c+5.5); float u=abs(n.x)>abs(n.z)?p.z:p.x; vec2 s=vec2(.105+.06*hash(c+6.),.15); vec2 g=vec2(u,p.y)/s; id=floor(g)+c*97.; vec2 f=fract(g);
  float open=k<.35?1.:step(.22,f.x); return vec4(open*step(.30,f.y)*step(abs(n.y),.5),k,hash(id),hash(c+4.4));
}
