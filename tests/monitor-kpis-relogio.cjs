// Relógio falso para os testes do Monitor: com FAKE_NOW (ISO), Date.now() e new Date() partem desse instante e seguem andando de verdade.
// Usado com NODE_OPTIONS=--require=<este arquivo> no servidor de teste (horário determinístico, qualquer fuso do processo).
const base = Date.parse(process.env.FAKE_NOW || ""), Real = Date;
if (Number.isFinite(base)) {
  const inicio = Real.now(), agora = () => base + (Real.now() - inicio);
  globalThis.Date = class extends Real {
    constructor(...a) { if (a.length === 0) super(agora()); else super(...a); }
    static now() { return agora(); }
  };
}
