# Models & Keys

Go to Settings → AI Provider → Add Provider and select DeepSeek, OpenAI, Anthropic, or Mistral. Enter your API key and select Verify and save. Verification reads the model catalog and, for DeepSeek, the account balance. It does not send a prompt. If verification fails, Coco keeps the previous connection.

- Select the model and reasoning level in the composer. These APIs bill by usage, separately from ChatGPT or Claude subscriptions. When you send a message, the provider receives the necessary conversation history and tool results.
- To apply a selection to future chats, set it as the default in the model menu and confirm. Confirm the billing source again after replacing a key or opening a legacy chat without a connection record. Stop generation and resolve queued messages before switching.
- Use the provider’s overflow menu to refresh models and, for DeepSeek, the account balance. The balance includes grants and top-ups across the account. Coco marks it stale after five minutes. Refresh manually after restart. The conversation token count and context percentage are not remaining quota.
- Disconnect removes the local credential, not conversation history. If funds run out, top up and refresh. For rate limits, try again later. Coco does not switch billing sources or resubmit messages automatically.

The main process encrypts saved keys with Electron `safeStorage`. The runtime registers keys with Pi. Saved plaintext is not returned to the renderer or inherited by tool subprocesses through the environment. If encryption is unavailable, unlock the system keyring. Linux plaintext fallback is disabled.

Only development mode (`pnpm dev`) reads a temporary `DEEPSEEK_API_KEY`. A saved key takes precedence. Unset the variable to fully disconnect in development. Temporary keys require a new model confirmation at each startup. Each plugin manages its own account.
