# Models & keys

**A connection selects the account that provides and bills the service. A model is the choice you use for a chat.** If you already pay for a plan, check its sign-in method before choosing a metered API.

## Add a connection

1. Open Settings → AI Provider → Add Provider and search by brand.
2. Choose how to sign in. For a plan key, match your region and edition. Enter keys in settings, never in a chat.
3. Select the model control below the composer. Choose a connection on the left and a model on the right. If available, set a reasoning level such as `off`, `high` or `max`.
4. Send “Reply only with: Connected.” A reply confirms this model request worked. To check tool use, [try a plugin query](/en/workflows).

## Choose the right billing source

| Your service                                                                      | Choose in Coco                   | What to check                                                                                                                           |
| --------------------------------------------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| ChatGPT                                                                           | OpenAI → Sign in with ChatGPT    | Select the account and workspace in your browser. Check [ChatGPT usage](https://chatgpt.com/settings/usage).                            |
| Kimi Code, Qwen Token Plan, Xiaomi MiMo Token Plan, OpenCode Go, Z.AI Coding Plan | Corresponding plan key           | Coco encrypts the key locally without online validation. A listed model does not establish quota. Check overage settings.               |
| OpenRouter                                                                        | Browser authorization or API key | Browser sign-in uses a temporary loopback callback to obtain a separate key. Calls use account credits.                                 |
| DeepSeek, OpenAI, Anthropic, Mistral                                              | Metered API key                  | Validation reads the model catalog. DeepSeek also reads the balance. OpenAI and Anthropic bill APIs separately from chat subscriptions. |

OpenRouter key checks and catalog validation do not send a conversation or prompt. Failed validation preserves the old connection. For ChatGPT, Coco lists only models visible to the account that Pi supports through the Responses API.

## Current chat, defaults and titles

- **This chat only**: select a model below the composer. Stop generation and resolve queued messages before switching. Recheck the billing source after replacing a key or opening a legacy session without a connection record.
- **Future chats**: under Settings → Model preferences, confirm the default model for new chats. Existing chats keep their selections.
- **Automatic titles**: by default Coco derives titles locally from the first message. If you enable a title model, the first successful reply in each new chat triggers a separate request with up to 500 characters from your first message. It excludes attachments, tool results and assistant replies. Another provider may handle and bill this request. Interactive plans are excluded. On failure, Coco keeps the local title.

## Balance and context are different

The ring beside the composer shows Pi's estimate of context use, model capacity and session token totals. The cache hit rate divides cache reads by all input tokens: uncached input, cache reads and cache writes. It excludes output. A dash means no recorded cache usage. Pi compacts context with the current model.

Your balance belongs to your provider account. Use the overflow menu on a metered connection to check a key or refresh models. DeepSeek balances include grants and top-ups for the entire account. They become stale after five minutes. Refresh manually after restarting. Top up if needed or wait out a rate limit. Coco does not switch accounts or resend your message in response.

## What leaves my computer?

When you send a message, the selected model service receives the input, conversation history and tool results needed to answer. Plugins may also contact weather or business services. Each plugin manages its own account.

The main process encrypts keys and ChatGPT credentials with Electron `safeStorage`. The runtime registers keys with Pi. It does not return saved plaintext to the renderer or pass it to tool subprocesses through the environment. Unlock the system keyring if secure storage is unavailable. Linux plaintext fallback is disabled.

## Disconnect or change accounts

Choose Disconnect from the overflow menu to remove local credentials. Conversation history stays on disk.

- OpenAI supports one connection at a time. Disconnect before switching accounts or using an API key. Coco requests ChatGPT revocation, clears local tokens and retains registration details. If revocation is unconfirmed, disconnect Coco in ChatGPT settings.
- To revoke an OpenRouter key remotely, use OpenRouter's key management page after disconnecting.
- Only `pnpm dev` reads a temporary `DEEPSEEK_API_KEY`. Saved keys take precedence. Confirm the model again on each startup with a temporary key. Unset the variable to disconnect fully.
