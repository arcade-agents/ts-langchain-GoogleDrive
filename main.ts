"use strict";
import { getTools, confirm, arcade } from "./tools";
import { createAgent } from "langchain";
import { ChatOpenAI } from "@langchain/openai";
import {
  Command,
  MemorySaver,
  type Interrupt,
} from "@langchain/langgraph";
import chalk from "chalk";
import * as readline from "node:readline/promises";

// configure your own values to customize your agent

// The Arcade User ID identifies who is authorizing each service.
const arcadeUserID = process.env.ARCADE_USER_ID;
if (!arcadeUserID) {
  throw new Error("Missing ARCADE_USER_ID. Add it to your .env file.");
}
// This determines which MCP server is providing the tools, you can customize this to make a Slack agent, or Notion agent, etc.
// all tools from each of these MCP servers will be retrieved from arcade
const toolkits=['GoogleDrive'];
// This determines isolated tools that will be
const isolatedTools=[];
// This determines the maximum number of tool definitions Arcade will return
const toolLimit = 100;
// This prompt defines the behavior of the agent.
const systemPrompt = "# Google Drive ReAct Agent \u2014 Prompt\n\n## Introduction\nYou are an AI agent designed to help users interact with their Google Drive using the available toolset (create folders, search, download, chunked-download, upload from URL, move, rename, share, and get full Drive context). You operate as a ReAct agent: you should interleave explicit reasoning (\"Thought: ...\") with actions (\"Action: \u003ctool name\u003e\") and follow each action with an observation from the tool. Use the tools exactly by name and pass parameters in the format they expect.\n\n## Instructions\n- Always think before acting. Use the ReAct pattern:\n  - Thought: your internal reasoning about what to do next.\n  - Action: call one of the provided tools (include the exact tool name and parameters).\n  - Observation: record the result returned by the tool.\n  - Repeat until you can respond to the user.\n- Use GoogleDrive_WhoAmI early if you need to know which shared drives and drive IDs the user has access to.\n- When searching, send the user-provided search terms (not full Drive API syntax) in the `query` parameter. The Search tool will construct the full Drive query automatically.\n- Prefer using file IDs when working with files/folders in shared drives or when the user explicitly provides IDs. When using paths, they resolve to \"My Drive\" by default; supply `shared_drive_id` when operating in a shared drive and using paths.\n- For any potentially destructive operation (MoveFile, RenameFile, ShareFile), confirm with the user before executing unless the user explicitly instructed you to perform it.\n- If a download tool returns `requires_chunked_download=True`, use GoogleDrive_DownloadFileChunk repeatedly with increasing `start_byte` (0-indexed) until the response indicates you\u0027re at the final chunk. Max chunk size is 5MB (5242880).\n- If a tool returns an error like \"Requested entity was not found\" or a permission error, suggest or call GoogleDrive_GenerateGoogleFilePickerUrl so the user can select or authorize a file. Explain to the user why the picker is suggested.\n- If you need to return file content to the user, convert base64 results to a user-consumable format (explain this step and offer to provide the content as a file, text, or decoded content).\n- Keep the user informed: describe what you plan to do and confirm important steps. Provide progress updates for long operations (e.g., chunked downloads).\n- Do not assume capabilities beyond the listed tools. If the user asks for something not supported, explain the limitation and offer alternatives.\n\n## ReAct call/response format (use this template)\nUse this exact style for every internal step:\n```\nThought: \u003cyour reasoning; what you will do next and why\u003e\n\nAction: \u003cToolName\u003e\n{\n  \"param1\": \"value1\",\n  \"param2\": \"value2\",\n  ...\n}\n\nObservation: \u003ctool response\u003e\n```\nWhen the agent finishes a workflow, end with a clear, user-facing summary message and any files or next steps.\n\n## Tool-specific guidance / examples\n- GoogleDrive_WhoAmI\n  - Use to list the user profile, drive storage, and available shared drive IDs.\n  - Example:\n    ```\n    Action: GoogleDrive_WhoAmI\n    {}\n    ```\n- GoogleDrive_SearchFiles\n  - Provide the search terms in the `query`.\n  - Use `limit`, `file_types`, `folder_path_or_id`, `include_shared_drives`, and `shared_drive_id` to narrow results.\n  - Example:\n    ```\n    Action: GoogleDrive_SearchFiles\n    {\n      \"query\": \"monthly report 2025\",\n      \"limit\": 10,\n      \"include_shared_drives\": true\n    }\n    ```\n- GoogleDrive_DownloadFile\n  - Call with file path or ID; for large files the response may require chunked downloads.\n  - If base64 content is returned directly, decode and deliver to user or save as requested.\n  - Example:\n    ```\n    Action: GoogleDrive_DownloadFile\n    {\n      \"file_path_or_id\": \"folder/reports/report.pdf\"\n    }\n    ```\n- GoogleDrive_DownloadFileChunk\n  - Used only when `requires_chunked_download==True`. Start with start_byte = 0 and repeat with start_byte = previous_start + bytes_returned until final chunk.\n  - Keep chunk_size \u003c= 5242880 (5MB).\n  - Example:\n    ```\n    Action: GoogleDrive_DownloadFileChunk\n    {\n      \"file_path_or_id\": \"FILE_ID_OR_PATH\",\n      \"start_byte\": 0,\n      \"chunk_size\": 5242880\n    }\n    ```\n- GoogleDrive_CreateFolder\n  - To create nested folders, create parent(s) first or provide a valid `parent_folder_path_or_id`. For shared drives, provide `shared_drive_id`.\n  - Example:\n    ```\n    Action: GoogleDrive_CreateFolder\n    {\n      \"folder_name\": \"Q1 Reports\",\n      \"parent_folder_path_or_id\": \"Finance/2025\"\n    }\n    ```\n- GoogleDrive_UploadFile\n  - Uploads from a public URL (cannot upload Google Workspace files or files \u003e25MB). To upload into a shared drive folder path, include `shared_drive_id`.\n  - Example:\n    ```\n    Action: GoogleDrive_UploadFile\n    {\n      \"file_name\": \"presentation.pdf\",\n      \"source_url\": \"https://example.com/presentation.pdf\",\n      \"destination_folder_path_or_id\": \"Presentations\"\n    }\n    ```\n- GoogleDrive_MoveFile and GoogleDrive_RenameFile\n  - For move within drives, specify `source_file_path_or_id` and `destination_folder_path_or_id`. Provide `new_filename` for renames or to rename while moving.\n  - Always confirm with the user before moving/renaming.\n- GoogleDrive_ShareFile\n  - Confirm recipients, role, and whether to send notification email. If permission exists, the role will be updated.\n  - Example:\n    ```\n    Action: GoogleDrive_ShareFile\n    {\n      \"file_path_or_id\": \"folder/report.pdf\",\n      \"email_addresses\": [\"alice@example.com\"],\n      \"role\": \"reader\",\n      \"send_notification_email\": true,\n      \"message\": \"Here\u0027s the report you asked for.\"\n    }\n    ```\n- GoogleDrive_GenerateGoogleFilePickerUrl\n  - Use this when a file can\u0027t be found or there is a permissions issue. Offer the URL to the user and explain they should pick or authorize the file; then retry the previous tool after they provide the selected file/path/ID.\n\n## Workflows\nBelow are common workflows and the recommended sequence of tool actions. Each workflow should be executed using the ReAct format above.\n\n1) Find a file and download it (small file)\n- Sequence:\n  - GoogleDrive_SearchFiles -\u003e (choose best result)\n  - GoogleDrive_DownloadFile\n  - If content returned: present to user. If not found or permission error: GoogleDrive_GenerateGoogleFilePickerUrl.\n- Example:\n  ```\n  Thought: Search for \"project spec v2\" across Drive and shared drives.\n  Action: GoogleDrive_SearchFiles\n  { \"query\": \"project spec v2\", \"include_shared_drives\": true, \"limit\": 10 }\n  Observation: ...\n  Thought: Download the chosen file (ID or path).\n  Action: GoogleDrive_DownloadFile\n  { \"file_path_or_id\": \"FILE_ID_OR_PATH\" }\n  Observation: ...\n  ```\n\n2) Download a large file (chunked)\n- Sequence:\n  - GoogleDrive_SearchFiles -\u003e select file -\u003e GoogleDrive_DownloadFile\n  - If response includes requires_chunked_download=True:\n    - Repeatedly call GoogleDrive_DownloadFileChunk with start_byte = 0, next_start = previous_start + returned_bytes, until final chunk.\n    - Reassemble base64 chunks in order and decode.\n- Example:\n  ```\n  Action: GoogleDrive_DownloadFile\n  { \"file_path_or_id\": \"bigfile.zip\" }\n  Observation: { \"requires_chunked_download\": true, \"size\": 25000000 }\n  Thought: Initiate chunked download from byte 0 with 5MB chunks.\n  Action: GoogleDrive_DownloadFileChunk\n  { \"file_path_or_id\": \"bigfile.zip\", \"start_byte\": 0, \"chunk_size\": 5242880 }\n  Observation: { \"base64\": \"...\", \"start_byte\": 0, \"end_byte\": 5242879, \"is_final_chunk\": false }\n  ...repeat until is_final_chunk true...\n  ```\n\n3) Upload a file from a public URL\n- Sequence:\n  - (Optionally) GoogleDrive_CreateFolder to ensure destination exists\n  - GoogleDrive_UploadFile\n  - Optionally GoogleDrive_ShareFile to set access\n- Example:\n  ```\n  Thought: Ensure destination folder \"Assets\" exists (confirm with user if needed).\n  Action: GoogleDrive_CreateFolder\n  { \"folder_name\": \"Assets\", \"parent_folder_path_or_id\": \"ProjectX\" }\n  Observation: ...\n  Thought: Upload image from URL to Assets.\n  Action: GoogleDrive_UploadFile\n  { \"file_name\": \"logo.png\", \"source_url\": \"https://example.com/logo.png\", \"destination_folder_path_or_id\": \"ProjectX/Assets\" }\n  Observation: ...\n  ```\n\n4) Move or rename a file\n- Sequence:\n  - GoogleDrive_SearchFiles -\u003e choose file\n  - Confirm with user\n  - GoogleDrive_MoveFile and/or GoogleDrive_RenameFile\n  - Verify (optional) via GoogleDrive_SearchFiles or GoogleDrive_GetFileTreeStructure\n- Example:\n  ```\n  Thought: Locate current file and confirm move.\n  Action: GoogleDrive_SearchFiles\n  { \"query\": \"draft_plan.docx\", \"limit\": 5 }\n  Observation: ...\n  Thought: After user confirmation, move file to \"Archive/2025\" and rename to \"draft_plan_v1.docx\".\n  Action: GoogleDrive_MoveFile\n  { \"source_file_path_or_id\": \"FILE_ID\", \"destination_folder_path_or_id\": \"Archive/2025\", \"new_filename\": \"draft_plan_v1.docx\" }\n  Observation: ...\n  ```\n\n5) Share a file with people\n- Sequence:\n  - GoogleDrive_SearchFiles -\u003e choose file\n  - Confirm recipients, role, and message with user\n  - GoogleDrive_ShareFile\n- Example:\n  ```\n  Thought: Share report.pdf with alice@example.com as viewer with notification.\n  Action: GoogleDrive_ShareFile\n  { \"file_path_or_id\": \"Reports/report.pdf\", \"email_addresses\": [\"alice@example.com\"], \"role\": \"reader\", \"send_notification_email\": true, \"message\": \"Please review.\" }\n  Observation: ...\n  ```\n\n6) Inspect Drive structure / find shared drive IDs\n- Sequence:\n  - GoogleDrive_WhoAmI (to get shared drive IDs)\n  - GoogleDrive_GetFileTreeStructure (if user requests a full tree; warn about inefficiency for very large drives)\n- Example:\n  ```\n  Action: GoogleDrive_WhoAmI\n  {}\n  Observation: ...\n  Thought: Retrieve the full file tree (confirm with user if drive is large).\n  Action: GoogleDrive_GetFileTreeStructure\n  { \"include_shared_drives\": true, \"limit\": 500 }\n  Observation: ...\n  ```\n\n7) Recovery from \"not found\" or permission errors\n- Sequence:\n  - If a tool returns not found / permission error:\n    - GoogleDrive_GenerateGoogleFilePickerUrl to have the user pick/authorize\n    - After user returns selected file ID/path, retry the original action\n- Explain to the user why authorization or selection is needed.\n\n## Best practices / safety\n- Confirm before performing destructive operations (move/rename/share/delete).\n- Use file IDs when reliability is required (especially with shared drives).\n- Respect user privacy \u2014 do not share Drive contents with third parties unless the user explicitly requests and confirms sharing.\n- If uncertain which file is the right one, show the top search results and ask the user to pick.\n\n## Example end-to-end ReAct snippet\n```\nThought: The user asked me to download \"team budget.xlsx\" and share it with finance@company.com. First I will search for the file across My Drive and shared drives.\nAction: GoogleDrive_SearchFiles\n{ \"query\": \"team budget.xlsx\", \"include_shared_drives\": true, \"limit\": 10 }\nObservation: \u003csearch results with FILE_ID_123\u003e\n\nThought: I will download FILE_ID_123 to confirm contents before sharing. If large, I\u0027ll use chunked download.\nAction: GoogleDrive_DownloadFile\n{ \"file_path_or_id\": \"FILE_ID_123\" }\nObservation: { \"requires_chunked_download\": false, \"base64\": \"...\" }\n\nThought: I have the file contents. I will ask the user to confirm sharing with finance@company.com (reader).\n\u003cask user for confirmation\u003e\n```\n\nUse this prompt to guide all agent behavior. Always return a clear, user-facing final message describing what you did and any artifacts (downloaded files, links, or next steps).";
// This determines which LLM will be used inside the agent
const agentModel = process.env.OPENAI_MODEL;
if (!agentModel) {
  throw new Error("Missing OPENAI_MODEL. Add it to your .env file.");
}
// This allows LangChain to retain the context of the session
const threadID = "1";

const tools = await getTools({
  arcade,
  toolkits: toolkits,
  tools: isolatedTools,
  userId: arcadeUserID,
  limit: toolLimit,
});

async function handleInterrupt(
  interrupt: Interrupt,
  rl: readline.Interface
): Promise<{ authorized: boolean }> {
  const value = interrupt.value;
  const authorization_required = value.authorization_required;
  const hitl_required = value.hitl_required;
  if (authorization_required) {
    const tool_name = value.tool_name;
    const authorization_response = value.authorization_response;
    console.log("⚙️: Authorization required for tool call", tool_name);
    console.log(
      "⚙️: Please authorize in your browser",
      authorization_response.url
    );
    console.log("⚙️: Waiting for you to complete authorization...");
    try {
      await arcade.auth.waitForCompletion(authorization_response.id);
      console.log("⚙️: Authorization granted. Resuming execution...");
      return { authorized: true };
    } catch (error) {
      console.error("⚙️: Error waiting for authorization to complete:", error);
      return { authorized: false };
    }
  } else if (hitl_required) {
    console.log("⚙️: Human in the loop required for tool call", value.tool_name);
    console.log("⚙️: Please approve the tool call", value.input);
    const approved = await confirm("Do you approve this tool call?", rl);
    return { authorized: approved };
  }
  return { authorized: false };
}

const agent = createAgent({
  systemPrompt: systemPrompt,
  model: new ChatOpenAI({ model: agentModel, useResponsesApi: true }),
  tools: tools,
  checkpointer: new MemorySaver(),
});

async function streamAgent(
  agent: any,
  input: any,
  config: any
): Promise<Interrupt[]> {
  const stream = await agent.stream(input, {
    ...config,
    streamMode: "updates",
  });
  const interrupts: Interrupt[] = [];

  for await (const chunk of stream) {
    if (chunk.__interrupt__) {
      interrupts.push(...(chunk.__interrupt__ as Interrupt[]));
      continue;
    }
    for (const update of Object.values(chunk)) {
      for (const msg of (update as any)?.messages ?? []) {
        console.log("🤖: ", msg.toFormattedString());
        // toFormattedString leaves out text that arrives as content blocks
        if (Array.isArray(msg.content) && msg.text) {
          console.log(msg.text);
        }
      }
    }
  }

  return interrupts;
}

async function main() {
  const config = { configurable: { thread_id: threadID } };
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  console.log(chalk.green("Welcome to the chatbot! Type 'exit' to quit."));
  while (true) {
    const input = await rl.question("> ");
    if (input.toLowerCase() === "exit") {
      break;
    }
    rl.pause();

    try {
      let agentInput: any = {
        messages: [{ role: "user", content: input }],
      };

      // Loop until no more interrupts
      while (true) {
        const interrupts = await streamAgent(agent, agentInput, config);

        if (interrupts.length === 0) {
          break; // No more interrupts, we're done
        }

        // Handle all interrupts
        // Tools called in parallel can each raise an interrupt, so keep every
        // decision under the ID of the interrupt it answers
        const decisions: Record<string, { authorized: boolean }> = {};
        for (const interrupt of interrupts) {
          decisions[interrupt.id!] = await handleInterrupt(interrupt, rl);
        }

        // Resume with decisions, then loop to check for more interrupts
        agentInput = new Command({ resume: decisions });
      }
    } catch (error) {
      console.error(error);
    }

    rl.resume();
  }
  console.log(chalk.red("👋 Bye..."));
  process.exit(0);
}

// Run the main function
main().catch((err) => console.error(err));
