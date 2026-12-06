import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const label = z.string().trim().min(1).max(40);
const blog = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/blog' }),
  schema: z.object({
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    date: z.coerce.date(),
    updated: z.coerce.date().optional(),
    category: label.default('随笔'),
    tags: z.array(label).default([]).transform((tags) => [...new Set(tags)]),
    draft: z.boolean().default(false),
    featured: z.boolean().default(false),
    sample: z.boolean().default(false),
  }),
});
export const collections = { blog };
