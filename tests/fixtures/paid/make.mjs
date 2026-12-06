// The test fixtures for BitsWorkbench's paid missions: a made-up pack (TESTP), its paid part
// built by learn-packs' own tools/paid.mjs, written beside this file. Its checks are the
// answers the tests look for in everything the browser receives.
//
//   node tests/fixtures/paid/make.mjs <a learn-packs checkout>
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const lp = process.argv[2]
const out = path.dirname(fileURLToPath(import.meta.url))
const { paidParts, openAnswers } = await import(path.join(lp, 'tools/paid.mjs'))

const objective = (id, goals, extra = {}) => ({ type: 'objective', id, title: `Objective ${id}`, instructions: 'Light the **LEDs**.', code: 'from botcore import *\n', goals, ...extra })
const sampler = {
  format: 2, id: 'TESTP', title: 'Paid test pack', brief: 'For the tests', board: 'codebot',
  missions: [{ id: 'TESTP_A', title: 'Free mission', brief: 'The sampler', flow: [objective('TESTP_A_1', [{ md: 'All on', check: { has: 'leds.user(0b11111111)' } }])] }],
}
const rest = {
  format: 2, id: 'TESTP', continues: 'TESTP_A',
  missions: [
    {
      id: 'TESTP_B', title: 'First paid mission', brief: 'Paid, open first',
      flow: [
        objective('TESTP_B_1', [
          { md: 'Some of the LEDs', check: { has: 'leds.user(0b10010110)' } },
          { md: 'Say the word', check: { prints: 'paid-sentinel-42' } },
        ]),
        { type: 'quiz', id: 'TESTP_B_QZ', title: 'Check', questions: [{ id: 'TESTP_B_Q1', q: 'How many?', answers: [{ a: 'Seven', correct: true }, { a: 'Three' }, { a: 'Nine' }] }] },
      ],
    },
    {
      id: 'TESTP_C', title: 'Second paid mission', brief: 'Opens once the first is done',
      flow: [
        objective('TESTP_C_1', [{ md: 'Show the word', check: { has: 'display.show("SECRET_C")' } }]),
        {
          type: 'journey', id: 'TESTP_C_J', title: 'A short journey', promise: 'Make it blink.',
          chapters: [{ id: 'TESTP_C_J1', title: 'Blink', steps: [
            { id: 'TESTP_C_S1', say: 'Read this.' },
            { id: 'TESTP_C_S2', say: 'Light the middle ones.', do: { has: 'leds.user(0b01011010)' } },
            { id: 'TESTP_C_S3', ask: 'Which lights the middle ones?', answers: [{ a: '0b01011010', correct: true }, { a: '0b11111111' }] },
          ] }],
        },
      ],
    },
    { id: 'TESTP_D', title: 'Third paid mission', flow: [objective('TESTP_D_1', [{ md: 'Last', check: { has: 'leds.user(0b00001111)' } }])] },
  ],
}
const parts = paidParts(rest)
fs.mkdirSync(out, { recursive: true })
const write = (name, text) => fs.writeFileSync(path.join(out, name), text)
write('TESTP.sampler.json', JSON.stringify(sampler) + '\n')
write('TESTP.index.json', JSON.stringify(parts.index) + '\n')
write('TESTP.server.json', JSON.stringify(parts.server, null, 1) + '\n')
for (const m of parts.missions) {
  if (openAnswers(m.doc).length) throw new Error(`${m.id}: open answers`)
  write(`TESTP.${m.id}.json`, m.bytes)
}
console.log(parts.index.missions.map((m) => `${m.id} ${m.bytes}`).join('\n'))
