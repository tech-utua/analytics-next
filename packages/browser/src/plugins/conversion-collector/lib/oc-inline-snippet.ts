import { OC_RAW_SESSION_KEY } from './oc-capture'

/**
 * Snippet inline para o `<head>`, ANTES do GTM e de qualquer pixel. O SDK
 * carrega async, então só ele não garante tirar o `oc` da URL antes de
 * terceiros. O snippet guarda o `oc` cru na sessão e limpa a barra de
 * endereço sem reescrever os outros params; o SDK decodifica quando carregar.
 *
 * Mantenha em ES5 e sem dependências. Documentado em
 * docs/conversion-sdk/onecontrol-oc.md.
 */
export const OC_INLINE_SNIPPET = `(function(w){try{var l=w.location,s=l.search;if(!/[?&]oc=/.test(s))return;var p=s.slice(1).split("&"),k=[],v=null;for(var i=0;i<p.length;i++){if(p[i].split("=")[0]==="oc"){v=p[i].slice(3)}else if(p[i]){k.push(p[i])}}if(v!==null){try{w.sessionStorage.setItem("${OC_RAW_SESSION_KEY}",decodeURIComponent(v))}catch(e){}}w.history.replaceState(w.history.state,"",l.pathname+(k.length?"?"+k.join("&"):"")+l.hash)}catch(e){}})(window);`
