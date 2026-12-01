// Reporter node:test qui affiche une checklist lisible :
//
//   TP3 — Moteur de matchmaking
//     ✅ Un joueur peut rejoindre la file
//     ❌ La tolérance s'élargit avec l'attente
//        → Attendu : …
//          Indice : …
//     1/2 — il reste 1 point à corriger
//
// Une section = le `describe` de premier niveau de chaque fichier.

interface TestEventData {
  name: string;
  nesting: number;
  file?: string;
  details?: { type?: 'suite' | 'test'; error?: unknown; duration_ms?: number };
  skip?: boolean | string;
  todo?: boolean | string;
}

interface TestEvent {
  type: string;
  data: TestEventData;
}

interface Point {
  name: string;
  ok: boolean;
  lines: string[];
}

interface ErrorLike {
  message?: string;
  code?: string;
  cause?: unknown;
  failureType?: string;
}

function explain(error: unknown): string[] {
  let err = error as ErrorLike | undefined;
  if (err?.failureType === 'testTimeoutFailure') {
    return [
      'Le test a dépassé le délai imparti.',
      'Indice : une promesse jamais résolue, un événement jamais émis ou un message jamais envoyé ?',
    ];
  }
  // node:test enveloppe l'erreur d'origine dans une ERR_TEST_FAILURE.
  while (err && err.code === 'ERR_TEST_FAILURE' && err.cause) err = err.cause as ErrorLike;
  if (err?.failureType === 'testTimeoutFailure') return explain(err);
  const message = String(err?.message ?? err ?? 'Erreur inconnue').trim();
  if (message.startsWith('TODO(')) return [`Pas encore implémenté (${message.split('\n')[0]})`];
  if (message.startsWith('Attendu')) return message.split('\n');
  if (/cancelled|annul/i.test(message) && /parent|promise resolution/i.test(message)) {
    return ['Test interrompu (le fichier de vérification s’est arrêté prématurément).'];
  }
  const firstLines = message.split('\n').slice(0, 3);
  return [`Erreur inattendue : ${firstLines[0]}`, ...firstLines.slice(1)];
}

const pluralize = (n: number, word: string): string => `${n} ${word}${n > 1 ? 's' : ''}`;

export default async function* reporter(source: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  let points: Point[] = [];
  let total = 0;
  let passed = 0;
  const sections: { title: string; ok: number; count: number }[] = [];

  const flush = (title: string, suiteError?: unknown): string => {
    // Une erreur au niveau de la suite (ex. : before() qui échoue) sans test enfant.
    if (points.length === 0 && suiteError !== undefined) {
      points.push({ name: 'Chargement de la suite', ok: false, lines: explain(suiteError) });
    }
    const ok = points.filter((p) => p.ok).length;
    total += points.length;
    passed += ok;
    sections.push({ title, ok, count: points.length });
    let out = `\n${title}\n`;
    for (const point of points) {
      out += `  ${point.ok ? '✅' : '❌'} ${point.name}\n`;
      point.lines.forEach((line, i) => {
        out += `     ${i === 0 ? '→ ' : '  '}${line}\n`;
      });
    }
    const missing = points.length - ok;
    out += `  ${ok}/${points.length} — ${
      missing === 0 ? 'tout est bon 🎉' : `il reste ${pluralize(missing, 'point')} à corriger`
    }\n`;
    points = [];
    return out;
  };

  for await (const event of source) {
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const { data } = event;
    const isSuite = data.details?.type === 'suite';
    const failed = event.type === 'test:fail';

    if (data.nesting === 0) {
      if (isSuite) {
        yield flush(data.name, failed ? data.details?.error : undefined);
      } else {
        // Test hors describe, ou échec de chargement d'un fichier entier.
        const name = data.file ? data.file.replace(/^.*[\\/]verify[\\/]/, 'verify/') : data.name;
        points.push({ name: data.name, ok: !failed, lines: failed ? explain(data.details?.error) : [] });
        yield flush(failed ? `Fichier ${name}` : name);
      }
      continue;
    }
    if (isSuite) continue; // sous-suites : seuls les tests feuilles comptent
    points.push({ name: data.name, ok: !failed, lines: failed ? explain(data.details?.error) : [] });
  }

  let out = '\n────────────────────────────────────────\n';
  for (const s of sections) out += `${s.ok === s.count ? '✅' : '❌'} ${s.title} : ${s.ok}/${s.count}\n`;
  out += `\nTotal : ${passed}/${total} point(s) validé(s)\n`;
  yield out;
}
