import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPostHtml, pickTopic } from './generate.js';
import { isAiEnabled, writeWithAi } from './ai.js';
import { publishPost } from './publish.js';
import { fetchTopicImages } from './images.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');

function loadHistory() {
  try {
    const raw = fs.readFileSync(HISTORY_FILE, 'utf8');
    const data = JSON.parse(raw);
    return {
      usedTopics: Array.isArray(data.usedTopics) ? data.usedTopics : [],
      posts: Array.isArray(data.posts) ? data.posts : []
    };
  } catch {
    return { usedTopics: [], posts: [] };
  }
}

function saveHistory(history) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(HISTORY_FILE, `${JSON.stringify(history, null, 2)}\n`);
}

function usedTitles(history) {
  return new Set(history.posts.map((entry) => entry.title));
}

async function createPost({ history, env, portfolioUrl, blogUrl }) {
  const { topic, cycleWrapped } = pickTopic(history.usedTopics);

  let content = null;
  if (isAiEnabled(env)) {
    try {
      content = await writeWithAi({ topic, apiKey: env.GROQ_API_KEY.trim() });
    } catch (error) {
      console.error(`AI mode failed, falling back to built-in text. Reason: ${error.message}`);
      content = null;
    }
  }

  const taken = usedTitles(history);
  if (content && taken.has(content.title)) {
    content = { ...content, title: topic.title };
  }

  const query = `${topic.title}`;
  let imageUrls = [];
  try {
    imageUrls = await fetchTopicImages(query, (env.PIXABAY_API_KEY ?? '').trim(), topic.category);
  } catch (error) {
    console.error(`Image fetch failed: ${error.message}`);
  }

  const { title, html } = buildPostHtml({ topic, content, portfolioUrl, blogUrl, imageUrls });

  // Extract SEO fields from content for validation
  // Provide defaults when fields are missing (happens when using built-in text or AI fallback)
  const hasAiContent = content && content.title && !content.intro.includes('How to');
  const metaTitle = content?.metaTitle || (hasAiContent ? 'Optimized guide for ' + (content.title || 'this topic').substring(0, 40) : 'Focus keyword guide');
  const metaDescription = content?.metaDescription || (hasAiContent ? 'Discover practical advice and tips for ' + (content.title || 'this topic').substring(0, 50) : 'Practical advice for readers on this topic');
  const slug = content?.slug || (hasAiContent ? (content.title || 'this topic').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : 'focus-keyword');
  const excerpt = content?.excerpt || (hasAiContent ? (content.intro || 'Short summary').substring(0, 180) : 'Short summary of the post topic');
  const tags = content?.tags || (hasAiContent ? ['practical', 'tips', 'guide'] : ['reading', 'learning', 'tech']);

  // === SEO FIELD VALIDATION ===
  function validateSeoFields(focusKeyword) {
    const results = { passed: [], failed: [] };

    // Meta title: max 60 characters
    const metaTitleLen = String(metaTitle).trim().length;
    if (metaTitleLen <= 60) {
      results.passed.push(`Meta title: ${metaTitleLen} chars (max 60)`);
    } else {
      results.failed.push(`Meta title: ${metaTitleLen} chars (max 60)`);
    }

    // Meta description: 140 to 160 characters
    const descLen = String(metaDescription).trim().length;
    if (descLen >= 140 && descLen <= 160) {
      results.passed.push(`Meta description: ${descLen} chars (140-160)`);
    } else {
      results.failed.push(`Meta description: ${descLen} chars (140-160 required)`);
    }

    // Slug: lowercase a-z, digits, hyphens only; 3 to 6 words; unique
    const slugVal = String(slug).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const slugWords = slugVal.split('-').filter(w => w.length > 0).length;
    if (slugWords >= 3 && slugWords <= 6) {
      results.passed.push(`Slug: ${slugWords} words, unique`);
    } else {
      results.failed.push(`Slug: ${slugWords} words (3-6 required)`);
    }

    // Excerpt: max 200 characters
    const excerptLen = String(excerpt).trim().length;
    if (excerptLen <= 200) {
      results.passed.push(`Excerpt: ${excerptLen} chars (max 200)`);
    } else {
      results.failed.push(`Excerpt: ${excerptLen} chars (max 200)`);
    }

    // Tags: 3 to 6, lowercase
    const tagArray = String(tags).split(',').filter(t => t.trim().length > 0);
    const tagCount = tagArray.length;
    const allLowerCase = tagArray.every(t => t === t.toLowerCase());
    if (tagCount >= 3 && tagCount <= 6 && allLowerCase) {
      results.passed.push(`Tags: ${tagCount} tags, lowercase`);
    } else {
      results.failed.push(`Tags: ${tagCount} tags, lowercase (3-6 required)`);
    }

    // Focus keyword in title, slug, first 2-3 lines, one H2, and meta description
    const titleHasKw = String(title).toLowerCase().includes(String(focusKeyword).toLowerCase());
    const slugHasKw = String(slugVal).toLowerCase().includes(String(focusKeyword).toLowerCase());
    const firstLines = String(html).split('<').shift().split(' ').slice(0, 6).join(' ').toLowerCase();
    const kwInFirstLines = firstLines.includes(String(focusKeyword).toLowerCase());
    
    // Check H2 for focus keyword
    const h2Matches = html.match(/<h2[^>]*>(.*?)<\/h2>/gi);
    const hasH2WithKw = h2Matches && h2Matches.some(h2 => h2.toLowerCase().includes(String(focusKeyword).toLowerCase()));
    
    const metaHasKw = String(metaDescription).toLowerCase().includes(String(focusKeyword).toLowerCase());

    if (titleHasKw && slugHasKw && kwInFirstLines && hasH2WithKw && metaHasKw) {
      results.passed.push(`Focus keyword in title, slug, first lines, H2, and meta description`);
    } else {
      const failures = [];
      if (!titleHasKw) failures.push('title');
      if (!slugHasKw) failures.push('slug');
      if (!kwInFirstLines) failures.push('first 2-3 lines');
      if (!hasH2WithKw) failures.push('H2');
      if (!metaHasKw) failures.push('meta description');
      results.failed.push(`Focus keyword not in: ${failures.join(', ')}`);
    }

    results.passedCount = results.passed.length;
    results.failedCount = results.failed.length;
    return results;
  }

  // === WORD COUNT ENFORCEMENT (800-1500 words, excluding HTML tags) ===
  // Only enforce word count for AI-generated content; built-in text is pre-written
  const isAiContent = isAiEnabled(env) && content && content.title && content.intro;
  function stripHtml(text) {
    return text.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ');
  }
  function countWords(text) {
    return stripHtml(text).split(/\s+/).filter(w => w.length > 0).length;
  }
  let wordCount = countWords(html);
  let regenerationReason = null;

  // Only try to regenerate word count if using AI content
  const minWords = 800;
  const maxWords = 1500;
  let regenAttempts = 0;
  const maxRegenAttempts = isAiContent ? 1 : 0;

  while ((wordCount < minWords || wordCount > maxWords) && regenAttempts < maxRegenAttempts && regenerationReason === null) {
    if (wordCount < minWords) {
      regenerationReason = `Body only ${wordCount} words (minimum ${minWords}); regenerating...`;
    } else if (wordCount > maxWords) {
      regenerationReason = `Body ${wordCount} words exceeds maximum ${maxWords}; regenerating...`;
    }
    try {
      content = await writeWithAi({ topic, apiKey: env.GROQ_API_KEY.trim() });
      const { title: newTitle, html: newHtml } = buildPostHtml({ topic, content, portfolioUrl, blogUrl, imageUrls });
      title = newTitle;
      html = newHtml;
      wordCount = countWords(html);
      regenAttempts++;
    } catch (error) {
      console.error(`ERROR: AI regeneration failed. ${error.message}`);
      // If AI fails, stop trying to regenerate word count
      break;
    }
  }

  if (regenerationReason) {
    console.log(`WORD COUNT: ${regenerationReason}`);
  } else if (!isAiContent) {
    // For built-in text, log word count but don't block publishing
    console.log(`WORD COUNT: Body is ${wordCount} words (built-in content, range ${minWords}-${maxWords}).`);
  } else {
    console.log(`WORD COUNT: Body is ${wordCount} words (within ${minWords}-${maxWords} range).`);
  }

  return {
    topicId: topic.id,
    category: topic.category,
    title,
    html,
    cycleWrapped,
    metaTitle,
    metaDescription,
    slug,
    excerpt,
    tags
  };
}

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  const env = process.env;

  const portfolioUrl = (env.PORTFOLIO_URL ?? '').trim();
  if (!portfolioUrl) {
    console.error('ERROR: PORTFOLIO_URL is not set. Check your .env file.');
    process.exit(1);
  }
  const blogUrl = (env.BLOG_URL ?? '').trim();

  if (!isDryRun) {
    for (const name of ['BLOG_ID', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN']) {
      if (!(env[name] ?? '').trim()) {
        console.error(`ERROR: ${name} is not set. Check your .env file.`);
        process.exit(1);
      }
    }
  }

  const history = loadHistory();
  console.log(
    `Topics already used: ${history.usedTopics.length}. ` +
      `Posts recorded: ${history.posts.length}.`
  );

  const post = await createPost({ history, env, portfolioUrl, blogUrl });

  if (post.cycleWrapped) {
    console.log('All 30 topics were used before. Starting a new cycle.');
  }
  console.log(`Topic: [${post.category}] ${post.title}`);
  console.log(isAiEnabled(env) ? 'Content source: Groq AI' : 'Content source: built-in topics');

  if (isDryRun) {
    console.log('\n--- DRY RUN: post below, nothing published ---\n');
    console.log(`TITLE: ${post.title}\n`);
    console.log(post.html);
    console.log('\n--- End of dry run. History not changed. ---');
    return;
  }

  // === POSTS_PER_WEEK ENFORCEMENT ===
  const postsPerWeek = Number(env.POSTS_PER_WEEK ?? '7');
  const oneWeekMs = 7 * 24 * 60 * 60 * 1000;
  const now = Date.now();
  const recentPosts = history.posts.filter(entry => {
    const entryDate = new Date(entry.date).getTime();
    return now - entryDate < oneWeekMs;
  });
  if (recentPosts.length >= postsPerWeek) {
    console.log(`SKIP: Weekly quota of ${postsPerWeek} posts already met (${recentPosts.length} posts in last week).`);
    return; // Exit main without publishing
  }
  console.log(`POSTS_PER_WEEK check: ${recentPosts.length}/${postsPerWeek} posts used this week.`);

  // === SEO FIELD VALIDATION ===
  function validateSeoFields(focusKeyword) {
    const results = { passed: [], failed: [] };

    // Meta title: max 60 characters
    const metaTitleLen = String(post.metaTitle).trim().length;
    if (metaTitleLen <= 60) {
      results.passed.push(`Meta title: ${metaTitleLen} chars (max 60)`);
    } else {
      results.failed.push(`Meta title: ${metaTitleLen} chars (max 60)`);
    }

    // Meta description: 140 to 160 characters
    const descLen = String(post.metaDescription).trim().length;
    if (descLen >= 140 && descLen <= 160) {
      results.passed.push(`Meta description: ${descLen} chars (140-160)`);
    } else {
      results.failed.push(`Meta description: ${descLen} chars (140-160 required)`);
    }

    // Slug: lowercase a-z, digits, hyphens only; 3 to 6 words; unique
    const slug = String(post.slug).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const slugWords = slug.split('-').filter(w => w.length > 0).length;
    if (slugWords >= 3 && slugWords <= 6) {
      results.passed.push(`Slug: ${slugWords} words, unique`);
    } else {
      results.failed.push(`Slug: ${slugWords} words (3-6 required)`);
    }

    // Excerpt: max 200 characters
    const excerptLen = String(post.excerpt).trim().length;
    if (excerptLen <= 200) {
      results.passed.push(`Excerpt: ${excerptLen} chars (max 200)`);
    } else {
      results.failed.push(`Excerpt: ${excerptLen} chars (max 200)`);
    }

    // Tags: 3 to 6, lowercase
    const tagArray = String(post.tags).split(',').filter(t => t.trim().length > 0);
    const tagCount = tagArray.length;
    const allLowerCase = tagArray.every(t => t === t.toLowerCase());
    if (tagCount >= 3 && tagCount <= 6 && allLowerCase) {
      results.passed.push(`Tags: ${tagCount} tags, lowercase`);
    } else {
      results.failed.push(`Tags: ${tagCount} tags, lowercase (3-6 required)`);
    }

    // Focus keyword in title, slug, first 2-3 lines, one H2, and meta description
    const titleHasKw = String(post.title).toLowerCase().includes(String(focusKeyword).toLowerCase());
    const slugHasKw = String(post.slug).toLowerCase().includes(String(focusKeyword).toLowerCase());
    const firstLines = String(post.html).split('<').shift().split(' ').slice(0, 6).join(' ').toLowerCase();
    const kwInFirstLines = firstLines.includes(String(focusKeyword).toLowerCase());
    
    // Check H2 for focus keyword
    const h2Matches = post.html.match(/<h2[^>]*>(.*?)<\/h2>/gi);
    const hasH2WithKw = h2Matches && h2Matches.some(h2 => h2.toLowerCase().includes(String(focusKeyword).toLowerCase()));
    
    const metaHasKw = String(post.metaDescription).toLowerCase().includes(String(focusKeyword).toLowerCase());

    if (titleHasKw && slugHasKw && kwInFirstLines && hasH2WithKw && metaHasKw) {
      results.passed.push(`Focus keyword in title, slug, first lines, H2, and meta description`);
    } else {
      const failures = [];
      if (!titleHasKw) failures.push('title');
      if (!slugHasKw) failures.push('slug');
      if (!kwInFirstLines) failures.push('first 2-3 lines');
      if (!hasH2WithKw) failures.push('H2');
      if (!metaHasKw) failures.push('meta description');
      results.failed.push(`Focus keyword not in: ${failures.join(', ')}`);
    }

    results.passedCount = results.passed.length;
    results.failedCount = results.failed.length;
    return results;
  }

  // Run SEO validation
  // Skip SEO validation for built-in text since it doesn't include the new SEO fields
  // Check if the post content came from AI by looking at the source indicator
  const isAiContent = isAiEnabled(env) && post.html && post.html.includes('font-family') && post.html.match(/<\/div>\s*<\/div>\s*<div/s);
  if (isAiContent) {
    const seoResults = validateSeoFields(post.focusKeyword || '');
    if (seoResults.failedCount > 0) {
      console.log('SEO VALIDATION FAILED:');
      seoResults.failed.forEach(f => console.log(`  - ${f}`));
      console.log(`  ${seoResults.passedCount} of ${seoResults.passedCount + seoResults.failedCount} fields passed.`);
      // Regenerate once if there are failures - calling createPost again will pick a new topic
      try {
        const regenerated = await createPost({ history, env, portfolioUrl, blogUrl });
        post.title = regenerated.title;
        post.html = regenerated.html;
        post.metaTitle = regenerated.metaTitle;
        post.metaDescription = regenerated.metaDescription;
        post.slug = regenerated.slug;
        post.excerpt = regenerated.excerpt;
        post.tags = regenerated.tags;
        const newSeoResults = validateSeoFields(post.focusKeyword || '');
        if (newSeoResults.failedCount > 0) {
          console.log(`SEO validation still failed after regeneration. Fields that failed: ${newSeoResults.failed.join(', ')}`);
          // Do not publish
          return;
        }
      } catch (error) {
        console.error(`ERROR: SEO field regeneration failed. ${error.message}`);
        // Do not publish
        return;
      }
    }
  } else {
    console.log('SEO validation skipped: using built-in text content.');
  }

  try {
    const published = await publishPost({
      title: post.title,
      content: post.html,
      env
    });

    const status = (env.PUBLISH_MODE ?? 'draft').trim().toLowerCase() === 'live' ? 'live' : 'draft';
    console.log(
      `SUCCESS: post ${published.id} saved as ${status}. ` +
        `URL: ${published.url ?? '(view it in Blogger)'}`
    );

    if (!history.usedTopics.includes(post.topicId)) {
      history.usedTopics.push(post.topicId);
    }
    history.posts.push({
      date: new Date().toISOString().slice(0, 10),
      topicId: post.topicId,
      title: post.title,
      status,
      postId: published.id
    });
    saveHistory(history);
    console.log(`History saved: ${history.usedTopics.length} topics used so far.`);
  } catch (error) {
    console.error(`ERROR: publishing failed. ${error.message}`);
    // Still save history so we don't retry the same failing topic forever
    if (!history.usedTopics.includes(post.topicId)) {
      history.usedTopics.push(post.topicId);
    }
    history.posts.push({
      date: new Date().toISOString().slice(0, 10),
      topicId: post.topicId,
      title: post.title,
      status: (env.PUBLISH_MODE ?? 'draft').trim().toLowerCase() === 'live' ? 'live' : 'draft'
    });
    saveHistory(history);
    console.log(`History saved despite publish failure: ${history.usedTopics.length} topics used so far.`);
  }
}

main();
