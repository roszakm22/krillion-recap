# Krillion recap on Cloudflare

Power Automate reads the Teams group chat and posts the finished card. A
separate Cloudflare Worker renders the chart. This setup uses Cloudflare
Browser Run and a private R2 bucket. It does not need Azure or Microsoft Graph.

## Deploy the Worker

From this directory, log into Wrangler with your Cloudflare account. If the
account prompts you to enable R2 or Browser Run, review its plan before
provisioning them. Run:

```sh
npx wrangler login
npx wrangler r2 bucket create krillion-recap-images
npx wrangler r2 bucket lifecycle add krillion-recap-images krillion-expiry recaps/ --expire-days 7
npx wrangler deploy
npx wrangler secret put RECAP_KEY
```

Use a generated random secret. Keep the bucket private and its public access
setting off. The Worker serves each PNG at an unguessable URL for seven days.
Anyone who has a chart URL can view that chart during that window. Share the
URL only with the intended group. Only the chart PNG is written to R2.

[Browser Run screenshot endpoint](https://developers.cloudflare.com/browser-run/quick-actions/screenshot-endpoint/).
[R2 commands](https://developers.cloudflare.com/r2/reference/cli-commands/).

## Connect the existing flow

1. Keep the **Recurrence** at 14:00 Central and the **Microsoft Teams → Get
   messages in a chat** action set to **your Krillion group chat**. Use **Top = 50**
   and **Order By = createdDateTime desc**. Follow additional pages if the
   result does not yet reach local midnight.
2. Add **Data Operations → Filter array**. Use the Teams output's `value`
   array as the input and the following condition in advanced mode. This
   forwards candidate score posts and keeps ordinary chat out of the request.

   ```text
   @contains(toLower(coalesce(item()?['body']?['content'], '')), 'krillion #')
   ```

3. Add the **HTTP** action and name it `Render_recap`. POST to
   `https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/recap`. Use
   `Content-Type: application/json` and an `Authorization: Bearer ...` header
   containing your Worker key. Enable secure inputs/outputs for the HTTP
   action. The request body is an object with a `messages` property containing
   the filtered array. Assemble it with this expression if your filter action
   is named `Filter_array`:

   ```text
   setProperty(json('{}'), 'messages', body('Filter_array'))
   ```

   The Worker uses the current Central calendar day. An optional `date`
   string in `YYYY-MM-DD` format overrides it for a backfill.
4. Add a condition with `body('Render_recap')?['hasScores']` equal to
   `true`. In the Yes branch, use **Microsoft Teams → Post card in a chat or
   channel**. Set **Post as** to **Flow bot**, **Post in** to **Group chat**,
   and select **your Krillion group chat**. Set the card field using the expression
   `string(body('Render_recap')?['card'])`. The card requests full width in Teams
   and has an **Open full-size chart** button for narrow screens.
5. For `!krillion`, use the Teams trigger **When a new message is added to a
   chat or channel** on the same chat. Convert its message body to plain text,
   trim it, and match `!krillion` exactly. Run the same read, filter, render,
   and post steps in the matching branch.

The posting action uses the standard Teams connector. The outbound **HTTP**
action is the step to test for Premium access in your Microsoft environment.
