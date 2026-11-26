import { test } from 'node:test'
import assert from 'node:assert/strict'
import { basicMessageVariations, getVariationIssue, approvedMessageVersions, assignMessageVersions } from '../src/utils/messageVariations.js'
import { createVariationService } from '../src/services/message-variations.service.js'
import { fallbackPhrasePairs } from '../src/utils/fallbackPhrases.js'

const original = 'Hello {{lead.name}}, your appointment is today at 3 PM. Please bring your ID. Thank you.'
const alternatives = [original.replace('Hello', 'Hi'), original.replace('Thank you.', 'Thanks.')]
const response = (values = alternatives) => new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ alternatives: values }) }] } }] }))

test('basic fallback preserves greeting/closing priority and skips unrelated words', () => {
  assert.deepEqual(basicMessageVariations(original), alternatives)
  assert.deepEqual(basicMessageVariations('Appointment today at 3 PM.'), [])
  assert.deepEqual(basicMessageVariations('Hi {{lead.name}}.'), ['Hello {{lead.name}}.', 'Hey {{lead.name}}.'])
  for (const text of ['Say hello to Maria.', 'https://example.test/thanks', 'This is a thank you.', 'May bayad bukas.']) {
    assert.deepEqual(basicMessageVariations(text), [], text)
  }
  assert.ok(basicMessageVariations('Send [Thank you].').every(text => text.includes('[Thank you]')))
  assert.deepEqual(basicMessageVariations('HELLO {{lead.name}}. THANK YOU!'), ['HI {{lead.name}}. THANK YOU!', 'HELLO {{lead.name}}. THANKS!'])
})

test('all 390 fallback pairs are imported; boss-excluded pairs stay out', () => {
  assert.equal(fallbackPhrasePairs.length, 390)
  assert.equal(fallbackPhrasePairs.filter(pair => pair.language === 'en').length, 311)
  assert.equal(fallbackPhrasePairs.filter(pair => pair.language === 'fil').length, 79)
  const pairs = fallbackPhrasePairs.map(pair => pair.phrases.map(text => text.toLowerCase()).join('|'))
  assert.ok(pairs.includes('message us|pm is key'))
  assert.ok(pairs.includes('may promo|naka-promo'))
  assert.ok(!pairs.includes('cancel|pause'))
  assert.ok(!pairs.includes('if|when'))
  assert.ok(fallbackPhrasePairs.every(pair => pair.phrases.every(phrase => phrase.trim().length > 0)))
  assert.deepEqual(basicMessageVariations('Hi {{first_name}}! 👋 Ready to take your goals to the next level?'), [
    'Hello {{first_name}}! 👋 Ready to take your goals to the next level?',
    'Hi {{first_name}}! 👋 Are you ready to take your goals to the next level?',
  ])
})

test('common English chat phrases preserve questions, conditions, deadlines and message details', () => {
  const examples = [
    ['How can we help you today?', 'How can we assist you today?'],
    ['Could you please send the file before 3 PM?', 'Could you kindly send the file before 3 PM?'],
    ['Please upload the form to https://example.test/forms?id=123.', 'Kindly upload the form to https://example.test/forms?id=123.'],
    ['We apologize for the delay. Your refund is PHP 1,000.', 'We are sorry for the delay. Your refund is PHP 1,000.'],
    ['If you have questions, contact {{user.company_phone}}.', 'If you have any questions, contact {{user.company_phone}}.'],
    ['We will get back to you tomorrow.', "We'll get back to you tomorrow."],
    ["We're happy to help. Do not send passwords.", 'We are happy to help. Do not send passwords.'],
    ['Thank you for your feedback.', 'Thanks for your feedback.'],
    ['Have a great weekend!', 'Have a wonderful weekend!'],
  ]
  for (const [input, expected] of examples) {
    assert.ok(basicMessageVariations(input).includes(expected), input)
    assert.equal(getVariationIssue(input, expected), null)
  }
  for (const input of ['That sounds good enough to eat.', 'That is correctable.',
    'The filename is "Please upload".', 'Message: `We will get back to you tomorrow.`']) {
    assert.deepEqual(basicMessageVariations(input), [], input)
  }
  for (const text of basicMessageVariations('No refunds. Do not pay today. Reply STOP to unsubscribe.')) {
    assert.equal(getVariationIssue('No refunds. Do not pay today. Reply STOP to unsubscribe.', text), null)
    assert.match(text, /No refunds\. Do not .* today\./i)
    assert.match(text, /\bSTOP\b/)
  }
  assert.ok(basicMessageVariations('That is correct. Please keep your receipt.').includes("That's correct. Please keep your receipt."))
})

test('English matches take priority in mixed English/Filipino messages without translating either language', () => {
  const input = 'Please attach your receipt. Please upload your form. Maraming salamat po.'
  assert.deepEqual(basicMessageVariations(input), [
    'Kindly attach your receipt. Please upload your form. Maraming salamat po.',
    'Please attach your receipt. Kindly upload your form. Maraming salamat po.',
  ])
})

test('expanded fallback preserves exact details, polite Filipino markers, and original language', () => {
  const english = 'Please bring your ID today at 3 PM. For more information, call +639171234567.'
  assert.deepEqual(basicMessageVariations(english), [
    'Kindly bring your ID today at 3 PM. For more information, call +639171234567.',
    'Please bring your ID today at 3 PM. For further information, call +639171234567.',
  ])
  const filipino = 'Maaari po kayong tumawag bukas sa +639171234567. Maraming salamat po.'
  assert.deepEqual(basicMessageVariations(filipino), [
    'Maaari po kayong tumawag bukas sa +639171234567. Salamat po nang marami.',
    'Puwede po kayong tumawag bukas sa +639171234567. Maraming salamat po.',
  ])
  assert.deepEqual(basicMessageVariations('PLEASE BRING YOUR ID.'), ['KINDLY BRING YOUR ID.'])
  assert.deepEqual(basicMessageVariations('please bring your ID.'), ['kindly bring your ID.'])
  assert.deepEqual(basicMessageVariations('Please Bring your ID.'), ['Kindly Bring your ID.'])
})

test('phrases inside quotes, links, placeholders and unrelated clauses remain literal', () => {
  for (const text of [
    'Say "Please bring your ID."', 'Use `Please confirm` as the label.', 'Use “For more information”.',
    "Say 'Thank you for your support.'", '{{lead.name. Please send}}', '[Please bring]',
    'https://example.test/Please',
  ]) assert.deepEqual(basicMessageVariations(text), [], text)
  const filipinoReminder = 'May 15 ang appointment. Kung may mga tanong po kayo, tumawag.'
  for (const text of basicMessageVariations(filipinoReminder)) {
    assert.equal(getVariationIssue(filipinoReminder, text), null)
    assert.match(text, /May 15 ang appointment/i)
    assert.match(text, /Kung may mga tanong po kayo/i)
  }
  for (const text of basicMessageVariations('Huwag tumawag bukas. PHP 1,000 ang halaga.')) {
    assert.equal(getVariationIssue('Huwag tumawag bukas. PHP 1,000 ang halaga.', text), null)
    assert.match(text, /huwag/i)
    assert.match(text, /bukas/i)
    assert.match(text, /PHP 1,000/)
  }
  assert.ok(basicMessageVariations('Do not call today. Reply STOP to unsubscribe.').every(text => /\bSTOP\b/.test(text) && !/\bQUIT\b/.test(text)))
  const withQuotes = 'Please send "Please bring your ID" to {{lead.phone}}.'
  const quotedVariations = basicMessageVariations(withQuotes)
  assert.ok(quotedVariations.includes('Kindly send "Please bring your ID" to {{lead.phone}}.'))
  assert.ok(quotedVariations.every(text => text.includes('"Please bring your ID"') && text.includes('{{lead.phone}}')))
})

test('multiple matches still return at most two unique alternatives, each with one small edit', () => {
  const text = 'Please bring your ID. Please send your form. For more details, contact us. Thank you for your time.'
  const result = basicMessageVariations(text)
  assert.equal(result.length, 2)
  assert.equal(new Set(result).size, 2)
  assert.ok(result.every(item => !getVariationIssue(text, item)))
  assert.deepEqual(basicMessageVariations('Please bring your ID. Please bring your form.'), [
    'Kindly bring your ID. Please bring your form.', 'Please bring your ID. Kindly bring your form.',
  ])
})

test('protected details reject changed, removed, duplicated or newly introduced values', () => {
  const text = 'Hello {{lead.name}}, pay PHP 1,000 today before 3 PM at https://example.test/pay. Do not reply. Thank you.'
  assert.equal(getVariationIssue(text, text.replace('Hello', 'Hi')), null)
  for (const modified of [text.replace('1,000', '100'), text.replace('today', 'tomorrow'), text.replace('PM', 'AM'),
    text.replace('not ', ''), text.replace('before', 'after'), text.replace('PHP', 'USD'), text.replace('lead.name', 'lead.phone'),
    text.replace('/pay', '/other'), text + ' {{lead.name}}', text + ' Pay 100 now.']) {
    assert.ok(getVariationIssue(text, modified), modified)
  }
  assert.ok(getVariationIssue('Do not send today.', 'Do send today.'))
})

test('send contract requires exactly two reviewed alternatives; original-only campaigns remain supported', () => {
  assert.deepEqual(approvedMessageVersions(original, undefined), [original])
  assert.deepEqual(approvedMessageVersions(original, { originalMessage: original, alternatives, reviewed: true }), [original, ...alternatives])
  assert.throws(() => approvedMessageVersions(original, { originalMessage: original, alternatives: [], reviewed: true }))
  for (const value of [null, { originalMessage: original, alternatives, reviewed: false },
    { originalMessage: 'changed', alternatives, reviewed: true }, { originalMessage: original, alternatives: [original], reviewed: true },
    { originalMessage: original, alternatives: [...alternatives, 'third'], reviewed: true },
    { originalMessage: original, alternatives: [original.replace('3 PM', '4 PM')], reviewed: true }]) {
    assert.throws(() => approvedMessageVersions(original, value))
  }
})

test('shuffling keeps global and each device counts balanced, including uneven allocation and one-version fallback', () => {
  for (const counts of [[51, 52, 10], [1, 2, 3], [2, 2, 2], [100], [1]]) {
    const assignments = counts.flatMap((count, device) => Array.from({ length: count }, () => ({ assignedDeviceId: String(device) })))
    for (const versions of [[original], [original, ...alternatives]]) {
      const assigned = assignMessageVersions(versions, assignments)
      assert.equal(assigned.length, assignments.length)
      const balanced = (items: string[]) => {
        const totals = versions.map(text => items.filter(item => item === text).length)
        assert.ok(Math.max(...totals) - Math.min(...totals) <= 1)
      }
      balanced(assigned)
      counts.forEach((_, device) => balanced(assigned.filter((_, index) => assignments[index].assignedDeviceId === String(device))))
    }
  }
})

test('Gemini makes one bounded server-side request for two alternatives and caches per workspace', async () => {
  let calls = 0
  const generate = createVariationService({ apiKey: 'test-secret', fetcher: (async (url, init) => {
    calls++
    assert.match(String(url), /gemini-3\.5-flash-lite:generateContent$/)
    assert.ok(!String(url).includes('test-secret'))
    const body = JSON.parse(init!.body as string)
    assert.equal((init!.headers as Record<string, string>)['x-goog-api-key'], 'test-secret')
    assert.equal(body.generationConfig.responseSchema.properties.alternatives.maxItems, 2)
    assert.equal(body.tools, undefined)
    assert.match(body.contents[0].parts[0].text, /\{\{lead.name\}\}/)
    return response()
  }) as typeof fetch })
  assert.equal((await generate('workspace', original)).source, 'ai')
  await generate('workspace', original)
  assert.equal(calls, 1)
  await generate('other-workspace', original)
  await generate('workspace', original, true)
  assert.equal(calls, 3)
})

test('quota errors use basic fallback and respect cooldown even on regeneration', async () => {
  let time = 0, calls = 0
  const generate = createVariationService({ apiKey: 'test', now: () => time, fetcher: (async () => {
    calls++; return new Response('', { status: 429, headers: { 'retry-after': '120' } })
  }) as typeof fetch })
  const result = await generate('workspace', original)
  assert.deepEqual(result, { source: 'basic', reason: 'quota', alternatives })
  await generate('workspace', original, true)
  await generate('other', 'Hi there.', true)
  assert.equal(calls, 1)
  time = 121_000
  await generate('workspace', original, true)
  assert.equal(calls, 2)
})

test('missing key, provider failures, timeout and invalid responses safely fall back', async () => {
  assert.equal((await createVariationService({ apiKey: '' })('workspace', original)).reason, 'not_configured')
  const cases: Array<() => Promise<Response>> = [
    async () => new Response('', { status: 403 }), async () => new Response('', { status: 503 }),
    async () => { throw new Error('network failure') }, async () => response([original, original]),
    async () => response([original.replace('3 PM', '4 PM'), alternatives[1]]),
    async () => new Response(JSON.stringify({ candidates: [{ finishReason: 'MAX_TOKENS' }] })),
    async () => new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'broken JSON' }] } }] })),
  ]
  for (const fetcher of cases) {
    const result = await createVariationService({ apiKey: 'test', fetcher: fetcher as typeof fetch })('workspace', original)
    assert.equal(result.source, 'basic')
    assert.deepEqual(result.alternatives, alternatives)
  }
  const generate = createVariationService({ apiKey: 'test', timeoutMs: 5, fetcher: (async (_url, init) =>
    new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('abort'))))) as typeof fetch })
  assert.equal((await generate('workspace', original)).source, 'basic')
})

test('duplicate in-flight requests coalesce, repeated regeneration is capped', async () => {
  let calls = 0
  const generate = createVariationService({ apiKey: 'test', fetcher: (async () => { calls++; return response() }) as typeof fetch })
  await Promise.all([generate('workspace', original), generate('workspace', original)])
  assert.equal(calls, 1)
  for (let i = 0; i < 12; i++) await generate('workspace', original, true)
  assert.equal(calls, 10)
  assert.equal((await generate('workspace', original, true)).reason, 'busy')
})


test('AI reservations fail closed and cached generations do not consume allowance', async () => {
  let calls=0, reservations=0, releases=0
  const blocked=createVariationService({apiKey:'test',reserve:async()=>{throw new Error('budget exhausted')},fetcher:async()=>{calls++;return response()}})
  assert.equal((await blocked('account',original)).source,'basic');assert.equal(calls,0)
  const allowed=createVariationService({apiKey:'test',reserve:async()=>{reservations++;return async()=>{releases++}},fetcher:async()=>{calls++;return response()}})
  await allowed('account',original);await allowed('account',original)
  assert.equal(calls,1);assert.equal(reservations,1);assert.equal(releases,1)
  await allowed('account',original,true)
  assert.equal(reservations,2);assert.equal(releases,2)
})
