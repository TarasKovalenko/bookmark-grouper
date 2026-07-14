(function () {
  const BG = (window.BG = window.BG || {});

  const AI_ERRORS = { NO_KEY: "NO_KEY", AUTH: "AUTH", NETWORK: "NETWORK", BAD_RESPONSE: "BAD_RESPONSE" };
  const ENDPOINT = "https://api.anthropic.com/v1/messages";

  const GROUP_SCHEMA = {
    type: "object",
    properties: {
      groups: {
        type: "array",
        items: {
          type: "object",
          properties: {
            group: { type: "string" },
            bookmarkIds: { type: "array", items: { type: "string" } },
          },
          required: ["group", "bookmarkIds"],
          additionalProperties: false,
        },
      },
    },
    required: ["groups"],
    additionalProperties: false,
  };

  function buildGroupRequest(bookmarks, { model }) {
    const list = bookmarks.map((b) => ({ id: b.id, title: b.title, url: b.url }));
    const prompt =
      "Group these browser bookmarks into a small number of clearly-named, useful " +
      "categories. Assign every bookmark to exactly one group. Return only the JSON " +
      "object described by the schema. Bookmarks:\n" + JSON.stringify(list);
    return {
      model,
      max_tokens: 4096,
      output_config: { format: { type: "json_schema", schema: GROUP_SCHEMA } },
      messages: [{ role: "user", content: prompt }],
    };
  }

  function parseGroupResponse(apiJson, bookmarks) {
    const textBlock = (apiJson.content || []).find((b) => b.type === "text");
    let parsed;
    try {
      parsed = JSON.parse(textBlock ? textBlock.text : "");
    } catch (e) {
      throw new Error(AI_ERRORS.BAD_RESPONSE);
    }
    const rawGroups = parsed && Array.isArray(parsed.groups) ? parsed.groups : null;
    if (!rawGroups) throw new Error(AI_ERRORS.BAD_RESPONSE);

    const validIds = new Set(bookmarks.map((b) => b.id));
    const placed = new Set();
    const groups = [];
    for (const g of rawGroups) {
      if (!g || typeof g.group !== "string" || !Array.isArray(g.bookmarkIds)) continue;
      const ids = g.bookmarkIds.filter((id) => validIds.has(id) && !placed.has(id));
      ids.forEach((id) => placed.add(id));
      if (ids.length) groups.push({ group: g.group, bookmarkIds: ids });
    }
    const leftover = bookmarks.map((b) => b.id).filter((id) => !placed.has(id));
    if (leftover.length) groups.push({ group: "Ungrouped", bookmarkIds: leftover });
    return groups;
  }

  async function suggestGroups(bookmarks, settings) {
    if (!settings.apiKey) throw new Error(AI_ERRORS.NO_KEY);
    const body = buildGroupRequest(bookmarks, { model: settings.model });
    let resp;
    try {
      resp = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": settings.apiKey,
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw new Error(AI_ERRORS.NETWORK);
    }
    if (resp.status === 401 || resp.status === 403) throw new Error(AI_ERRORS.AUTH);
    if (!resp.ok) throw new Error(AI_ERRORS.NETWORK);
    const json = await resp.json();
    return parseGroupResponse(json, bookmarks);
  }

  BG.AI_ERRORS = AI_ERRORS;
  BG.buildGroupRequest = buildGroupRequest;
  BG.parseGroupResponse = parseGroupResponse;
  BG.suggestGroups = suggestGroups;
})();
