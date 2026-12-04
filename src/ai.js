const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];

export function isAiEnabled(env) {
  return Boolean((env.GROQ_API_KEY ?? '').trim());
}

function clean(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeSections(sections) {
  if (!Array.isArray(sections)) return null;
  const cleaned = sections
    .map((section) => ({
      heading: clean(section?.heading),
      text: clean(section?.text)
    }))
    .filter((section) => section.heading.length > 2 && section.text.length > 40);

  if (cleaned.length < 3 || cleaned.length > 5) return null;
  return cleaned;
}

function normalizeTakeaways(takeaways, sections) {
  if (Array.isArray(takeaways)) {
    const cleaned = takeaways.map(clean).filter((item) => item.length > 3);
    if (cleaned.length >= 3) return cleaned.slice(0, 6);
  }
  return sections.map((section) => section.heading);
}

function extractJson(content) {
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1] : content;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error('AI response did not contain JSON.');
  }
  return JSON.parse(raw.slice(start, end + 1));
}

function buildPrompt(topic) {
  return [
    'You write practical, honest blog posts for beginners and small business owners.',
    '',
    'STRICT RULES:',
    '- The post must be FULLY about the given topic. Every paragraph must directly relate to the topic. Do not drift to unrelated subjects.',
    '- Only state facts that are widely known and stable. Never invent statistics, numbers, percentages, studies, quotes, awards, dates or citations.',
    '- Never claim a specific tool "increases results by X%" or similar made-up data. If a fact is uncertain, write the advice in general terms instead of a fake fact.',
    '- Do not fabricate tool names, features, prices, or version numbers.',
    '- Never use the words "click here", "read more", or hype language.',
    '- Write plain, specific, useful advice a reader can act on today.',
    '- No emojis, no markdown inside the text, no HTML.',
    '',
    'STRICT WORD RANGE: Blog body must be 800 to 1500 words (excluding HTML tags and credit line). Takeaways and checklist consistent with this length.',
    '',
    'TASK: Write one blog post about this topic:',
    'First, produce an outline (H2/H3 headings) for approval. Then write the full post following the outline and all rules below.',
    `Topic: ${topic.title}`,
    `Category: ${topic.category}`,
    `Angle to cover: ${topic.intro}`,
    'Make the post feel current and useful for readers right now: focus on what people are actively asking and doing around this topic this year. Keep every claim general knowledge only - no invented trends, numbers or dates.',
    '',
    'OUTLINE-FIRST FLOW:',
    '- FIRST: Produce an outline with H2 headings and bullet points for each section.',
    '- SECOND: I (the human) approve the outline.',
    'THEN: Write the full post following the approved outline.',
    '',
    'EXPERIENCE NOTES:',
    '- Provide 3-5 short experience points in the "My Experience Notes" field.',
    '- AI MUST use these notes in at least 2 places in the blog.',
    '- AI must NOT invent experiences that are not in these notes.',
    '',
    'FACTS TO CHECK:',
    '- Every number, name, date, measurement, or fact the AI writes',
    '- must be added to the "Facts to Check" list with a tick box.',
    '- Show the list next to the editor; each item has a tick box.',
    '- Wrong fact → I fix or delete it.',
    '',
    'SEO FIELDS:',
    '- Focus keyword must appear in: title, slug, first 2-3 lines, one H2, and meta description.',
    '- Meta title max 60 characters, keyword near start, format: "Blog Title │ Author Name".',
    '- Meta description 140-160 characters, keyword once, tells reader what they will get.',
    '- Excerpt max 200 characters for blog list cards.',
    '- Category: exactly one from fixed dropdown (Web Development, AI, Video Editing, Digital Marketing).',
    '- Tags: 3-6 tags, 1-3 words each, lowercase, reuse existing tags.',
    '- Cover image: 1200×630 px, under 300 KB. Upload or paste URL (verify it is an image).',
    '- Image alt text: 5-15 words, describes the image, no keyword stuffing.',
    '- Blog content: 800-1500 words. Intro of 2-3 lines with focus keyword. Short paragraphs (2-4 lines).',
    '- Headings: 5-8 H2s. H3 only where needed. Never H1 inside content. No skipping levels (H2 → H3 only).',
    '- Focus keyword in: title, slug, first 2-3 lines, one H2, and meta description. Do not overuse.',
    '- Internal links: 2-3 links ONLY to already-published blogs. Never invent links. Verify each link.',
    '- FAQs: 3-5 real questions people ask. Answers 2-4 lines each. Answers must match blog content.',
    '',
    'BLOG STRUCTURE:',
    '- Always save as Draft. Never publish.',
    '- Facts Checked tick box: Publish stays locked until ticked.',
    '- Hide from Google (noindex): default OFF. Only for test posts.',
    '- Author Name: shown on every blog and in author box at end.',
    '- Publish Date and Updated Date: updated date changes every time a published blog is edited.',
    '- Reading Time: words ÷ 200, shown as "X min read".',
    '- Canonical URL: must always be the blog\'s own permanent URL.',
    '',
    'NO CLICKBAIT AND NO FALSE PROMISES:',
    '- e.g., "become a pro in 2 days" is forbidden.',
    '- Always save as Draft. Never publish.',
    '',
    'Return ONLY valid JSON with exactly this shape:',
    '{',
    '  "title": "under 70 characters, no clickbait, clearly about the topic",',
    '  "intro": "3-4 sentences introducing the reader\'s problem, on topic",',
    '  "metaTitle": "max 60 characters, keyword near start, format: Blog Title │ Author Name"',
    '  "metaDescription": "140-160 characters, keyword once, tells reader what they will get"',
    '  "slug": "3-6 words, lowercase a-z, digits, hyphens only, include focus keyword"',
    '  "excerpt": "max 200 characters for blog list cards"',
    '  "tags": "3-6 tags, 1-3 words each, lowercase, reuse existing tags"',
    '  "sections": [',
    '    {"heading": "short heading", "text": "150-250 words of concrete, accurate advice with practical steps"}',
    '  ],',
    '  "takeaways": ["4 to 6 short bullet points"],',
    '  "closing": "2-3 sentences encouraging one small action this week"',
    '}',
    '',
    'The "sections" array must contain exactly 5 items. Total post should read like a complete guide.'
  ].join('\n');
}

/**
 * Ask Groq for a fresh, original post on the given topic.
 * Returns { title, intro, sections, takeaways, closing }.
 */
export async function writeWithAi({ topic, apiKey, fetchImpl = fetch }) {
  let lastError = null;

  for (const model of GROQ_MODELS) {
    try {
      return await requestGroq({ topic, apiKey, model, fetchImpl });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('No Groq models available.');
}

async function requestGroq({ topic, apiKey, model, fetchImpl }) {
  const response = await fetchImpl(GROQ_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model,
      temperature: 0.8,
      max_tokens: 2300,
      messages: [
        { role: 'system', content: 'You output only valid JSON. No markdown fences, no commentary.' },
        { role: 'user', content: buildPrompt(topic) }
      ]
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Groq ${model} failed (HTTP ${response.status}). ${body.slice(0, 160)}`);
  }

  const data = await response.json();
  const raw = data?.choices?.[0]?.message?.content;
  if (!raw) {
    throw new Error('Groq API returned an empty response.');
  }

  const parsed = extractJson(raw);

  const title = clean(parsed.title);
  const intro = clean(parsed.intro);
  const closing = clean(parsed.closing);
  const sections = normalizeSections(parsed.sections);

  if (title.length < 10 || title.length >= 70) {
    throw new Error('AI returned an invalid title length.');
  }
  if (intro.length < 40) {
    throw new Error('AI returned an intro that is too short.');
  }
  if (closing.length < 20) {
    throw new Error('AI returned an invalid closing.');
  }
  if (!sections) {
    throw new Error('AI returned an invalid number of sections.');
  }

  return {
    title,
    intro,
    sections,
    takeaways: normalizeTakeaways(parsed.takeaways, sections),
    closing
  };
}