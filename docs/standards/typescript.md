# TypeScript Standard

Purpose: Rules for all new `.ts` and `.tsx` files.

Read when: You edit a `.ts` or `.tsx` file.

## 1 Toolchain

| Task | Tool |
| :--- | :--- |
| Package manager | pnpm |
| Format and lint | Biome |
| Type check | `tsc` strict |
| Test | Vitest |
| Boundary validation | Zod |

1.1 Biome is the only formatter. Do not add another formatter.
1.2 Follow [code.md](code.md) for all language-independent rules.

## 2 Compiler

2.1 Set `strict` to `true` in `tsconfig.json`.
2.2 Set `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, and `noImplicitOverride` to `true`.
2.3 Do not lower a compiler option to pass a check.

## 3 Forbidden Constructs

3.1 Do not use `any`. Use `unknown` and narrow it.
3.2 Do not use the non-null operator `!`.
3.3 Do not use `@ts-ignore` or `@ts-expect-error`.
3.4 Do not use `as` to cast external data. Parse it with Zod.

## 4 Modules

4.1 Use ESM only. Do not use `require`.
4.2 Use `import type` for type-only imports.
4.3 Use named exports.
4.4 Use a default export only if a framework requires it.

## 5 Types

5.1 Define each boundary schema with Zod. Infer the type with `z.infer`.
5.2 Use a discriminated union. Do not use boolean flags for states.
5.3 Mark properties and arrays `readonly` by default.

DO:

```ts
type Result = { kind: "ok"; value: string } | { kind: "error"; error: Error };
```

DO NOT:

```ts
type Result = { ok: boolean; value?: string; error?: Error };
```

## 6 Async

6.1 Await every promise or return it.
6.2 Do not leave a floating promise.
6.3 Do not use an empty `catch`. Add context and rethrow, or handle the error.

## 7 Names

| Item | Style |
| :--- | :--- |
| Variable and function | `camelCase` |
| Type and class | `PascalCase` |
| File | `kebab-case.ts` |

## 8 Commands

| Command | Purpose |
| :--- | :--- |
| `make fix` | Format and fix with Biome |
| `make test` | Lint, format check, `tsc`, and Vitest |

## 9 Async State and Transitions

9.1 Keep the open flag of each of these elements separate from its content data:
- Dialog.
- Popover.
- Menu.
- Panel.

9.2 Keep the last content on screen until the close animation ends.
9.3 Take a snapshot of dialog text and form fields when the dialog opens.
9.4 Do not read live props that an action in the dialog changes.
9.5 Before you navigate to a new or changed item, await the reload of the data that the target screen reads.
9.6 Use the promise that `refetch` returns in `frontend/shell/lib/use-fetch.ts` for this wait.
9.7 Keep these states separate:
- Loading.
- Empty.
- Error.
- Not found.

9.8 Do not show the empty or not found state while a load runs.
9.9 Key each error to the request that failed.
9.10 Clear that error when the same request succeeds.
9.11 Show each failed user action with `useToast()` from `frontend/shell/lib/toast.tsx`.
9.12 Wrap each async user action in `singleFlight` from `frontend/shell/lib/single-flight.ts`.
9.13 Disable the control and show a pending label while the wrapped action runs.
9.14 After an `await` in an event handler, check that the component remains mounted and the route still matches.
9.15 Do this check before you navigate or set state.
9.16 Give each fetch in an effect a `live` flag or an `AbortController`.
9.17 Ignore a response for an old identifier.
9.18 Reset the state when the identifier changes.
9.19 Clear each timer, listener, poll, and stream on unmount.
9.20 Skip a poll tick while the previous poll runs.
9.21 Back off each retry and cap its delay.
9.22 Stop each retry on a permanent status.
9.23 Do not disable a focused input while a request runs.
9.24 Use `readOnly` and `aria-busy` on that input instead.
9.25 Move focus to a live element when a dialog closes or the focused row goes away.
9.26 Set the `force` option of `navigate` in `frontend/shell/frame/router.ts` to `true` only when the action must discard unsaved edits.
9.27 Put each transition decision in a pure function and test that function with plain data. The repo has no hook tests and no mocks.
9.28 Derive the selection, expansion, and highlight state from the route or the store. Do not set local state before a navigation, because a leave guard can cancel the navigation.
9.29 Give each reset key one meaning. Do not use a value that also changes on save as a reload key. The opened version is an example of such a value. Use a counter that only the load action increases.
9.30 Send the context of a user action to its handler. Examples are the pointer point and the source node. Do not let the handler pick a default place.
9.31 Before you report a change to state logic, check each transition that the change touches. Check load, save, undo, redo, cancel, a second toggle, and a version switch.
