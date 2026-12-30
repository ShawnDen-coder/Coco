# Models & Keys

Enter a DeepSeek API key in Settings. A configured provider means credentials are present, not that the service has validated them. Model requests send content to the provider.

The main process encrypts saved keys with Electron `safeStorage`. The runtime registers keys with Pi. Saved plaintext is not returned to the renderer or inherited by tool subprocesses through the environment. If encryption is unavailable, unlock the system keyring. Linux plaintext fallback is disabled.

For development, `DEEPSEEK_API_KEY` supplies a temporary key. A saved key takes precedence. If you delete the saved key but leave the variable set, it is used on next launch. Each plugin manages its own account.
