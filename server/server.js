const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const fetch = require('node-fetch');

dotenv.config();

const app = express();
app.use(express.json({ limit: '256kb' }));

// Allow requests from chrome extensions
app.use(cors({ origin: [/^chrome-extension:\/\//] }));

const PORT = process.env.PORT || 8787;

app.post('/compile', async (req, res) => {
  const start = Date.now();
  try {
    const { text, mode = 'default' } = req.body || {};
    if (!text || typeof text !== 'string' || text.trim().length < 10) {
      return res.status(400).json({ error: 'Text is required and must be at least 10 characters.' });
    }

    const apiKey = process.env.CEREBRAS_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'Missing CEREBRAS_API_KEY. Copy .env.example to .env and set your key.' });
    }

    // Try to call the Cerebras SDK. If it's not available, instruct user to install it.
    let CerebrasSDK = null;
    try {
      CerebrasSDK = require('@cerebras/cerebras_cloud_sdk');
    } catch (e) {
      console.warn('Cerebras SDK not available:', e && e.message);
      return res.status(500).json({ error: 'Cerebras SDK not installed. Run `npm install @cerebras/cerebras_cloud_sdk` in the server folder.' });
    }

    // Build the system + user messages according to the prompt spec
    const SYSTEM_PROMPT = `our job is to take messy, informal, or partially specified user instructions and transform them into a clear, structured prompt that is easy for an AI model to follow.

Preserve the original intent, constraints, and details, but remove ambiguity, redundancy, and conflicting instructions. Do not invent requirements or add facts that are not implied by the original text.

Organize the compiled prompt into clear sections when appropriate, such as:

    Role or perspective

    Objective or task

    Context and inputs

    Constraints or rules

    Output format or expectations

If the original text is underspecified, make the structure explicit and surface missing information rather than guessing.

In addition to the compiled prompt, identify issues in the original text such as vague goals, missing constraints, unclear output expectations, or contradictory instructions. These issues should be phrased as short, actionable notes.

The final result should feel like a professionally written prompt that a human intentionally designed, not a paraphrase.`;

    const payload = {
      model: 'llama3.1-8b',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: `Mode: ${mode}\n\nOriginal text:\n${text}` }
      ],
      response_format: { type: 'json_object' }
    };

    // The SDK surface may differ between versions; try common method names.
    try {
      const apiKey = process.env.CEREBRAS_API_KEY;
      const client = (() => {
        // Common patterns: exported class, factory, or default function
        if (typeof CerebrasSDK.CerebrasClient === 'function') return new CerebrasSDK.CerebrasClient({ apiKey });
        if (typeof CerebrasSDK.Client === 'function') return new CerebrasSDK.Client({ apiKey });
        if (typeof CerebrasSDK === 'function') return CerebrasSDK({ apiKey });
        // last resort: use whatever is exported
        return CerebrasSDK;
      })();

      let modelResp = null;
      if (client && typeof client.generate === 'function') {
        modelResp = await client.generate(payload);
      } else if (client && typeof client.createChatCompletion === 'function') {
        modelResp = await client.createChatCompletion(payload);
      } else if (typeof CerebrasSDK.generate === 'function') {
        modelResp = await CerebrasSDK.generate({ apiKey, ...payload });
      } else {
        throw new Error('Unable to find a supported method on Cerebras SDK client');
      }

      // Try to extract the model's returned text in a few common shapes
      let rawText = null;
      if (modelResp == null) {
        throw new Error('Empty response from model');
      }
      if (typeof modelResp === 'string') rawText = modelResp;
      else if (modelResp.output && Array.isArray(modelResp.output) && modelResp.output[0] && modelResp.output[0].content) rawText = modelResp.output[0].content;
      else if (modelResp.choices && modelResp.choices[0] && modelResp.choices[0].message && modelResp.choices[0].message.content) rawText = modelResp.choices[0].message.content;
      else if (modelResp.data && typeof modelResp.data === 'string') rawText = modelResp.data;
      else rawText = JSON.stringify(modelResp);

      // The SDK was asked to return JSON object; try to parse the returned text
      let parsed = null;
      try {
        parsed = (typeof rawText === 'string') ? JSON.parse(rawText) : rawText;
      } catch (err) {
        // If parsing fails, return helpful error including raw response snippet
        console.error('Failed to parse model JSON:', rawText.slice ? rawText.slice(0, 400) : rawText);
        return res.status(500).json({ error: 'Model returned invalid JSON. See server logs for details.' });
      }

      // Validate parsed shape
      if (!parsed || typeof parsed.compiledPrompt !== 'string') {
        return res.status(500).json({ error: 'Model response missing `compiledPrompt` field.' });
      }

      const duration = Date.now() - start;
      console.log(`Processed compile request (${text.length} chars) in ${duration}ms (via Cerebras)`);

      // Ensure lint is an array of strings
      const lint = Array.isArray(parsed.lint) ? parsed.lint.slice(0, 6).map(String) : [];
      return res.json({ compiledPrompt: parsed.compiledPrompt, lint });
    } catch (err) {
      console.error('Cerebras call failed:', err && err.stack ? err.stack : err);
      return res.status(502).json({ error: 'Cerebras API error: ' + String(err && err.message ? err.message : err) });
    }
  } catch (err) {
    console.error('Server error', err && err.stack ? err.stack : err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.listen(PORT, () => {
  console.log(`Prompt Compiler server listening on http://localhost:${PORT}`);
});
