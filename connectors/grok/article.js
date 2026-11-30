import { z } from 'zod'
import { cleanUrl } from '../../src/core/cleanUrl.ts'

const webUrl = z.url({ protocol: /^https?$/ }).max(4096)
const line = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .regex(/^[^\r\n]+$/)
export const articleSchema = {
  title: line,
  url: webUrl.describe('Original article URL, or the X post URL for a standalone post'),
  postUrl: webUrl.describe('X post where you found the article'),
  author: line.optional(),
  community: line.optional(),
  published: line.optional(),
  summary: z.string().trim().min(1).max(16000),
  relevance: z.string().trim().min(1).max(2000).describe('Why this matches the reading interests'),
  coverage: z
    .enum(['article', 'post_only'])
    .describe('Use post_only if only the discovery post was read'),
}

export function articleBody(article, source, key) {
  return [
    article.coverage === 'post_only'
      ? 'Summary of the X post (article unavailable)'
      : 'Article summary',
    article.summary,
    'Why this is worth reading\n' + article.relevance,
    [
      'Original: ' + source,
      'Discovered on X: ' + article.postUrl,
      article.author && 'Author: ' + article.author,
      article.community && 'Community: ' + article.community,
      article.published && 'Published: ' + article.published,
      'Collected: ' + new Date().toISOString(),
    ]
      .filter(Boolean)
      .join('\n'),
    '<!-- devot-capture ' + key + ' -->',
  ].join('\n\n')
}

export function canonicalSource(value) {
  const url = new URL(value)
  url.hash = ''
  if (
    /^(?:(?:www|mobile)\.)?(?:twitter|x)\.com$/.test(url.hostname) &&
    /^\/(?:\w+|i\/web)\/status\/\d+\/?$/.test(url.pathname)
  ) {
    url.hostname = 'x.com'
    url.pathname = url.pathname.replace(/\/$/, '')
    url.protocol = 'https:'
    url.search = ''
  }
  return cleanUrl(url)
}
