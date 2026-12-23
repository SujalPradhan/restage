vec3 sky(vec3 d,vec3 s){
  float h=max(d.y,0.),g=max(dot(normalize(vec3(d.x,d.y*.6,d.z)),s),0.);
  vec3 c=mix(vec3(.66,.74,.86),vec3(.075,.21,.50),1.-exp(-h*2.6));
  c=mix(c,vec3(1.25,.74,.42),pow(g,9.)*.72*exp(-h*3.2)); float k=max(dot(d,s),0.); c+=vec3(1.5,.78,.34)*(pow(k,24.)*.35+pow(k,220.)*1.1+pow(k,2600.)*14.);
  if(d.y>0.){ vec2 p=d.xz/(d.y+.10)*vec2(.75,1.5); float w=smoothstep(.46,.80,fbm(p+7.3))*smoothstep(0.,.10,d.y); vec3 l=mix(vec3(.88,.90,.95),vec3(1.35,.92,.68),pow(g,3.)); c=mix(c,l*(.75+.5*fbm(p*2.+3.)),w*.72); }
  return d.y<0.?mix(c,vec3(.20,.22,.25),smoothstep(0.,-.12,d.y)):c;
}
vec3 farCity(vec3 d,vec3 c,vec3 near){
  float a=atan(d.x,d.z);
  for(int i=0;i<4;i++){ float f=float(i),n=62.-11.*f,x=a*n+f*13.7,k=floor(x),h=hash(vec2(k,f)); float w=.12*hash(vec2(k,f+9.)); float top=(.025+.16*h*h*(.55+.45*sin(k*.37+f*2.)))*(1.05-.12*f);
    if(d.y<top&&abs(fract(x)-.5)<.5-w){ vec3 b=mix(c,near,.22+.20*f); vec2 u=vec2(fract(x)*9.,d.y*230.); float lit=step(.35,fract(u.x))*step(.4,fract(u.y)); c=b*(1.-.16*lit*(.3+f*.3)); } }
  return d.y<.012?mix(c,near,.5):c;
}
