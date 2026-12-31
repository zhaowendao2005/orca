import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const BotPolicyFile = lazyZodSchema(() => {
  const text = z.string().optional()
  const append = z
    .array(z.string())
    .transform((lines) => lines.filter((line) => line.trim()))
    .optional()
  const dir = z
    .string()
    .refine(
      (value) =>
        !/[:\p{Cc}`]/u.test(value) &&
        !value.split(/[\\/]/u).some((part) => !part || part === '..' || part === '.'),
      'Expected a directory relative to the repository, without . or .. segments'
    )
  return z.strictObject({
    schema: z.literal(1n, 'Expected schema = 1').transform(Number),
    overrides: z
      .strictObject({
        delegation_mode: z.enum(['replace', 'append']).optional(),
        delegation: text
      })
      .optional(),
    core_rules: z
      .strictObject({
        silence: text,
        worktree_hint: z.enum(['default', 'project-local', 'custom']).optional(),
        worktree_hint_text: text,
        append
      })
      .optional(),
    guides: z.strictObject({ append }).optional(),
    worktree: z
      .strictObject({
        default_placement: z
          .enum(['default', 'reuse-or-project-local', 'project-local'])
          .optional(),
        repo_relative_dir: dir.optional(),
        fail_if_repo_missing: z.boolean().optional()
      })
      .optional(),
    sync: z
      .strictObject({
        budget_seconds: z
          .bigint('Expected a positive integer')
          .positive()
          .max(BigInt(Number.MAX_SAFE_INTEGER))
          .transform(Number)
          .optional(),
        base_ref_strategy: text
      })
      .optional()
  })
})

export type BotPolicy = z.infer<typeof BotPolicyFile>
export type BotPolicyView = {
  effective: Omit<BotPolicy, 'sync'> & {
    sync: { budget_seconds: number | null; base_ref_strategy: string }
  }
  sources: Record<string, 'default' | 'toml'>
  rendered: string
  diff: Record<string, string | number | boolean | string[]>
}
