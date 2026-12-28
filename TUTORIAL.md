---
title: "Build a GoogleDrive agent with LangChain (TypeScript) and Arcade"
slug: "ts-langchain-GoogleDrive"
framework: "langchain-ts"
language: "typescript"
toolkits: ["GoogleDrive"]
tools: []
difficulty: "beginner"
generated_at: "2026-12-28T01:28:23Z"
source_template: "ts_langchain"
agent_repo: ""
tags:
  - "langchain"
  - "typescript"
  - "googledrive"
---

# Build a GoogleDrive agent with LangChain (TypeScript) and Arcade

In this tutorial you'll build an AI agent using [LangChain](https://js.langchain.com/) with [LangGraph](https://langchain-ai.github.io/langgraphjs/) in TypeScript and [Arcade](https://arcade.dev) that can interact with GoogleDrive tools — with built-in authorization and human-in-the-loop support.

## Prerequisites

- The [Bun](https://bun.com) runtime
- An [Arcade](https://arcade.dev) account and API key
- An OpenAI API key

## Project Setup

First, create a directory for this project, and install all the required dependencies:

````bash
mkdir googledrive-agent && cd googledrive-agent
bun install @arcadeai/arcadejs @langchain/langgraph @langchain/core langchain chalk
````

## Start the agent script

Create a `main.ts` script, and import all the packages and libraries. Imports from 
the `"./tools"` package may give errors in your IDE now, but don't worry about those
for now, you will write that helper package later.

````typescript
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
````

## Configuration

In `main.ts`, configure your agent's toolkits, system prompt, and model. Notice
how the system prompt tells the agent how to navigate different scenarios and
how to combine tool usage in specific ways. This prompt engineering is important
to build effective agents. In fact, the more agentic your application, the more
relevant the system prompt to truly make the agent useful and effective at
using the tools at its disposal.

````typescript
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
````

Set the following environment variables in a `.env` file:

````bash
ARCADE_API_KEY=your-arcade-api-key
ARCADE_USER_ID=your-arcade-user-id
OPENAI_API_KEY=your-openai-api-key
OPENAI_MODEL=gpt-5-mini
````

## Implementing the `tools.ts` module

The `tools.ts` module fetches Arcade tool definitions and converts them to LangChain-compatible tools using Arcade's Zod schema conversion:

### Create the file and import the dependencies

Create a `tools.ts` file, and add import the following. These will allow you to build the helper functions needed to convert Arcade tool definitions into a format that LangChain can execute. Here, you also define which tools will require human-in-the-loop confirmation. This is very useful for tools that may have dangerous or undesired side-effects if the LLM hallucinates the values in the parameters. You will implement the helper functions to require human approval in this module.

````typescript
import { Arcade } from "@arcadeai/arcadejs";
import {
  type ToolExecuteFunctionFactoryInput,
  type ZodTool,
  executeZodTool,
  isAuthorizationRequiredError,
  toZod,
} from "@arcadeai/arcadejs/lib/index";
import { type ToolExecuteFunction } from "@arcadeai/arcadejs/lib/zod/types";
import { tool } from "langchain";
import {
  interrupt,
} from "@langchain/langgraph";
import readline from "node:readline/promises";

// This determines which tools require human in the loop approval to run
const TOOLS_WITH_APPROVAL = ['GoogleDrive_CreateFolder', 'GoogleDrive_DownloadFile', 'GoogleDrive_DownloadFileChunk', 'GoogleDrive_GetFileTreeStructure', 'GoogleDrive_MoveFile', 'GoogleDrive_RenameFile', 'GoogleDrive_SearchFiles', 'GoogleDrive_ShareFile', 'GoogleDrive_UploadFile', 'GoogleDrive_WhoAmI', 'GoogleDrive_RemoveAllCollaborators', 'GoogleDrive_RemoveOtherCollaborators', 'GoogleDrive_RevokeFileAccess', 'GoogleDrive_SetGeneralAccess', 'GoogleDrive_UpdateFile'];
````

### Create a confirmation helper for human in the loop

The first helper that you will write is the `confirm` function, which asks a yes or no question to the user, and returns `true` if theuser replied with `"yes"` and `false` otherwise.

````typescript
// Prompt user for yes/no confirmation
export async function confirm(question: string, rl?: readline.Interface): Promise<boolean> {
  let shouldClose = false;
  let interface_ = rl;

  if (!interface_) {
      interface_ = readline.createInterface({
          input: process.stdin,
          output: process.stdout,
      });
      shouldClose = true;
  }

  const answer = await interface_.question(`${question} (y/n): `);

  if (shouldClose) {
      interface_.close();
  }

  return ["y", "yes"].includes(answer.trim().toLowerCase());
}
````

Tools that require authorization trigger a LangGraph interrupt, which pauses execution until the user completes authorization in their browser.

### Create the execution helper

This is a wrapper around the `executeZodTool` function. Before you execute the tool, however, there are two logical checks to be made:

1. First, if the tool the agent wants to invoke is included in the `TOOLS_WITH_APPROVAL` variable, human-in-the-loop is enforced by calling `interrupt` and passing the necessary data to call the `confirm` helper. LangChain will surface that `interrupt` to the agentic loop, and you will be required to "resolve" the interrupt later on. For now, you can assume that the reponse of the `interrupt` will have enough information to decide whether to execute the tool or not, depending on the human's reponse.
2. Second, if the tool was approved by the human, but it doesn't have the authorization of the integration to run, then you need to present an URL to the user so they can authorize the OAuth flow for this operation. For this, an execution is attempted, that may fail to run if the user is not authorized. When it fails, you interrupt the flow and send the authorization request for the harness to handle. If the user authorizes the tool, the harness will reply with an `{authorized: true}` object, and the system will retry the tool call without interrupting the flow.

````typescript
export function executeOrInterruptTool({
  zodToolSchema,
  toolDefinition,
  client,
  userId,
}: ToolExecuteFunctionFactoryInput): ToolExecuteFunction<any> {
  const { name: toolName } = zodToolSchema;

  return async (input: unknown) => {
    try {

      // If the tool is on the list that enforces human in the loop, we interrupt the flow and ask the user to authorize the tool

      if (TOOLS_WITH_APPROVAL.includes(toolName)) {
        const hitl_response = interrupt({
          authorization_required: false,
          hitl_required: true,
          tool_name: toolName,
          input: input,
        });

        if (!hitl_response.authorized) {
          // If the user didn't approve the tool call, we don't run it, and tell the LLM why
          return `The user denied permission to call ${toolName} with these arguments. The tool did not run.`;
        }
      }

      // Try to execute the tool
      const result = await executeZodTool({
        zodToolSchema,
        toolDefinition,
        client,
        userId,
      })(input);
      return result;
    } catch (error) {
      // If the tool requires authorization, we interrupt the flow and ask the user to authorize the tool
      if (error instanceof Error && isAuthorizationRequiredError(error)) {
        const response = await client.tools.authorize({
          tool_name: toolName,
          user_id: userId,
        });

        // We interrupt the flow here, and pass everything the handler needs to get the user's authorization
        const interrupt_response = interrupt({
          authorization_required: true,
          authorization_response: response,
          tool_name: toolName,
          url: response.url ?? "",
        });

        // If the user authorized the tool, we retry the tool call without interrupting the flow
        if (interrupt_response.authorized) {
          const result = await executeZodTool({
            zodToolSchema,
            toolDefinition,
            client,
            userId,
          })(input);
          return result;
        } else {
          // If the user didn't authorize the tool, we throw an error, which will be handled by LangChain
          throw new Error(
            `Authorization required for tool call ${toolName}, but user didn't authorize.`
          );
        }
      }
      throw error;
    }
  };
}
````

### Create the tool retrieval helper

The last helper function of this module is the `getTools` helper. This function will take the configurations you defined in the `main.ts` file, and retrieve all of the configured tool definitions from Arcade. Those definitions will then be converted to LangGraph `Function` tools, and will be returned in a format that LangChain can present to the LLM so it can use the tools and pass the arguments correctly. You will pass the `executeOrInterruptTool` helper you wrote in the previous section so all the bindings to the human-in-the-loop and auth handling are programmed when LancChain invokes a tool.


````typescript
// Initialize the Arcade client
export const arcade = new Arcade();

export type GetToolsProps = {
  arcade: Arcade;
  toolkits?: string[];
  tools?: string[];
  userId: string;
  limit?: number;
}


export async function getTools({
  arcade,
  toolkits = [],
  tools = [],
  userId,
  limit = 100,
}: GetToolsProps) {

  if (toolkits.length === 0 && tools.length === 0) {
      throw new Error("At least one tool or toolkit must be provided");
  }

  // Todo(Mateo): Add pagination support
  const from_toolkits = await Promise.all(toolkits.map(async (tkitName) => {
      const definitions = await arcade.tools.list({
          toolkit: tkitName,
          limit: limit
      });
      return definitions.items;
  }));

  const from_tools = await Promise.all(tools.map(async (toolName) => {
      return await arcade.tools.get(toolName);
  }));

  const all_tools = [...from_toolkits.flat(), ...from_tools];
  const unique_tools = Array.from(
      new Map(all_tools.map(tool => [tool.qualified_name, tool])).values()
  );

  const arcadeTools = toZod({
    tools: unique_tools,
    client: arcade,
    executeFactory: executeOrInterruptTool,
    userId: userId,
  });

  // Convert Arcade tools to LangGraph tools
  const langchainTools = arcadeTools.map(({ name, description, execute, parameters }) =>
    (tool as Function)(execute, {
      name,
      description,
      schema: parameters,
    })
  );

  return langchainTools;
}
````

## Building the Agent

Back on the `main.ts` file, you can now call the helper functions you wrote to build the agent.

### Retrieve the configured tools

Use the `getTools` helper you wrote to retrieve the tools from Arcade in LangChain format:

````typescript
const tools = await getTools({
  arcade,
  toolkits: toolkits,
  tools: isolatedTools,
  userId: arcadeUserID,
  limit: toolLimit,
});
````

### Write an interrupt handler

When LangChain is interrupted, it will emit an event in the stream that you will need to handle and resolve based on the user's behavior. For a human-in-the-loop interrupt, you will call the `confirm` helper you wrote earlier, and indicate to the harness whether the human approved the specific tool call or not. For an auth interrupt, you will present the OAuth URL to the user, and wait for them to finishe the OAuth dance before resolving the interrupt with `{authorized: true}` or `{authorized: false}` if an error occurred:

````typescript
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
````

### Create an Agent instance

Here you create the agent using the `createAgent` function. You pass the system prompt, the model, the tools, and the checkpointer. When the agent runs, it will automatically use the helper function you wrote earlier to handle tool calls and authorization requests.

````typescript
const agent = createAgent({
  systemPrompt: systemPrompt,
  model: new ChatOpenAI({ model: agentModel, useResponsesApi: true }),
  tools: tools,
  checkpointer: new MemorySaver(),
});
````

### Write the invoke helper

This last helper function handles the streaming of the agent’s response, and captures the interrupts. When the system detects an interrupt, it adds the interrupt to the `interrupts` array, and the flow interrupts. If there are no interrupts, it will just stream the agent’s to your console.

````typescript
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
````

### Write the main function

Finally, write the main function that will call the agent and handle the user input.

Here the `config` object configures the `thread_id`, which tells the agent to store the state of the conversation into that specific thread. Like any typical agent loop, you:

1. Capture the user input
2. Stream the agent's response
3. Handle any authorization interrupts
4. Resume the agent after authorization
5. Handle any errors
6. Exit the loop if the user wants to quit

````typescript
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
````

## Running the Agent

### Run the agent

```bash
bun run main.ts
```

You should see the agent responding to your prompts like any model, as well as handling any tool calls and authorization requests.

## Next Steps

- Clone the [repository](https://github.com/arcade-agents/ts-langchain-GoogleDrive) and run it
- Add more toolkits to the `toolkits` array to expand capabilities
- Customize the `systemPrompt` to specialize the agent's behavior
- Explore the [Arcade documentation](https://docs.arcade.dev) for available toolkits

