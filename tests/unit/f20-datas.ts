/** Instante (ms, UTC) de `AAAA-MM-DDTHH:MM` no fuso, sem usar o código do app. Só para horas que existem uma vez. */
export function utcDe(local: string, fuso: string): number {
  const alvo = Date.parse(`${local}:00Z`);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: fuso,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(alvo)
      .map((x) => [x.type, x.value]),
  );
  return 2 * alvo - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
}
