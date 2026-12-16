import { CP_RAW_SESSION_KEY } from './cp-arrival'

/**
 * Snippet inline para o `<head>`, ANTES do GTM, do GPT e de qualquer pixel. O
 * SDK carrega async, então só ele não garante tirar o `_cp` da URL antes do KV
 * do GAM. O snippet guarda o `_cp` cru na sessão e limpa a barra de endereço
 * sem reescrever os outros params; o SDK decodifica quando carregar.
 *
 * Mantenha em ES5 e sem dependências. Mesmo formato do `OC_INLINE_SNIPPET`.
 */
export const CP_INLINE_SNIPPET = `(function(w){try{var l=w.location,s=l.search;if(!/[?&]_cp=/.test(s))return;var p=s.slice(1).split("&"),k=[],v=null;for(var i=0;i<p.length;i++){if(p[i].split("=")[0]==="_cp"){v=p[i].slice(4)}else if(p[i]){k.push(p[i])}}if(v!==null){try{w.sessionStorage.setItem("${CP_RAW_SESSION_KEY}",decodeURIComponent(v))}catch(e){}}w.history.replaceState(w.history.state,"",l.pathname+(k.length?"?"+k.join("&"):"")+l.hash)}catch(e){}})(window);`
