/**
 * Get keywords from a query for Pixabay search.
 * Returns up to 3 keywords longer than 3 characters.
 */
function getKeywords(query) {
  const text = String(query || '').toLowerCase();
  const words = text.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 3);
  if (words.length === 0) return ['blog'];
  // Return top 3 keywords, prioritizing the most specific ones
  return words.slice(0, 3);
}

/**
 * Fetch topic-relevant images from Pixabay.
 * @param {string} query - Post topic/title
 * @param {string} apiKey - Pixabay API key from environment
 * @param {string} category - Post category (optional fallback)
 * @returns {Array} Accepted images with {url, page, alt} or empty array
 */
export async function fetchTopicImages(query, apiKey, category) {
  if (!apiKey) return [];

  const keywords = getKeywords(query);
  // Build a list of fallback queries: first use full topic, then individual keywords, then category
  const queries = [
    query,
    ...keywords,
    category ? category.toLowerCase() : ''
  ].filter(q => q.trim().length > 0);

  // Try each query until we find accepted images
  for (const searchQuery of queries) {
    try {
      let page = 1;
      let foundImage = null;

      // Try up to 2 pages
      for (let p = 1; p <= 2 && !foundImage; p++) {
        const url = `https://pixabay.com/api/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(searchQuery)}&per_page=20&orientation=horizontal&image_type=photo&safesearch=true&page=${p}`;
        const res = await fetch(url);
        if (!res.ok) continue;
        const data = await res.json();
        const hits = Array.isArray(data.hits) ? data.hits : [];

        for (const hit of hits) {
          // Accept only if tags contain at least one keyword from the topic
          const hitTags = (hit.tags || '').toLowerCase();
          const hasMatchingKeyword = keywords.some(k => hitTags.includes(k.toLowerCase()));
          if (hasMatchingKeyword) {
            foundImage = {
              url: hit.webformatURL || hit.largeImageURL,
              page: hit.pageURL,
              alt: hit.tags || searchQuery
            };
            break;
          }
        }

        // If we found an image on this page, stop looking
        if (foundImage) break;
      }

      if (foundImage) {
        // Verify the image URL is valid
        if (foundImage.url && foundImage.url.startsWith('http')) {
          return [{ url: foundImage.url, page: foundImage.page, alt: foundImage.alt }];
        }
      }
    } catch (e) {
      // Continue to next query on error
      continue;
    }
  }

  // No relevant image found - return empty (no generic/SVG fallback)
  return [];
}