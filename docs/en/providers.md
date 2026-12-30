# Models & Keys

Go to Settings → AI Provider → Add Provider and search by name. Select a brand before choosing the sign-in method, plan or region.

- **OpenAI → Sign in with ChatGPT:** Authorize Coco in your system browser. Select the account and workspace you want to use. Coco lists only visible models that Pi supports through the Responses API. Check [ChatGPT usage](https://chatgpt.com/settings/usage) for limits and credit settings. Disconnect before switching accounts or using an OpenAI API key. Coco requests revocation, clears local tokens and retains the registration for future sign-ins. If revocation is unconfirmed, disconnect Coco in ChatGPT settings.

- **Plan keys:** Kimi Code, Qwen Token Plan, Xiaomi MiMo Token Plan, OpenCode Go and Z.AI Coding Plan use plan-specific keys. Match your region and edition. Coco saves these keys locally without online verification. Pi's model list does not establish account access or remaining quota. Check the provider's overage settings.
- **Browser sign-in:** OpenRouter authorization uses Pi's temporary loopback callback to obtain a user-controlled API key. It uses account credits, not a subscription. Disconnect removes the local key. Revoke it in OpenRouter if necessary.
- **Usage-based keys:** DeepSeek, OpenAI, Anthropic and Mistral verify the model catalog. DeepSeek also reads the balance. OpenRouter checks the key. No prompt is sent. Failed verification preserves the existing connection. OpenAI and Anthropic API keys do not draw on ChatGPT or Claude subscriptions.
- **Model preferences:** Set the default chat model and title model independently in Settings. Titles use local text by default. Opting in sends up to 500 characters from the first user message after the first successful reply, without attachments, tool output or assistant replies. This extra request may go to a different provider and is billed separately. Interactive plans are excluded. If generation fails, Coco retains the local title. Pi compacts context with the current chat model.

- Select the model and reasoning level in the composer. Choose a provider on the left and select a model on the right. The slider shows the selected Pi level, such as `off`, `high` or `max`. When you send a message, the provider receives the necessary conversation history and tool results.
- To apply a selection to future chats, set the default chat model in settings and confirm. Confirm the billing source again after replacing a key or opening a legacy chat without a connection record. Stop generation and resolve queued messages before switching.
- Use the provider’s overflow menu to refresh models and, for DeepSeek, the account balance. The balance includes grants and top-ups across the account. Coco marks it stale after five minutes. Refresh manually after restart. The balance is separate from context usage.
- Hover over or click the ring near the send button to see Pi’s estimated context usage, model capacity and session token totals. The cache hit rate is cache reads divided by all input tokens (uncached input, cache reads and cache writes). It excludes output. A dash means there are no recorded cache tokens, not necessarily a 0% hit rate.
- Disconnect removes the local credential, not conversation history. If funds run out, top up and refresh. For rate limits, try again later. Coco does not switch billing sources or resubmit messages automatically.

The main process encrypts saved keys and ChatGPT credentials with Electron `safeStorage`. The runtime registers keys with Pi. Saved plaintext is not returned to the renderer or inherited by tool subprocesses through the environment. If encryption is unavailable, unlock the system keyring. Linux plaintext fallback is disabled.

Only development mode (`pnpm dev`) reads a temporary `DEEPSEEK_API_KEY`. A saved key takes precedence. Unset the variable to fully disconnect in development. Temporary keys require a new model confirmation at each startup. Each plugin manages its own account.
