# OverseerAi

Deterministic agent workforce engine with human-in-the-loop governance.

**OverseerAi** is a **deterministic agent workforce engine**.

It provides a structured way to run autonomous agents as a governed workforce
with clear roles, explicit permissions, human oversight, and safety boundaries.

This project is **not a chatbot framework** and **not a SaaS product**.
It is a core engine intended to be extended and integrated by developers.

## Why OverseerAi

Most agent systems fail at scale because:
- agents can do too much
- prompts become logic
- there is no clear authority or audit trail
- human control is bolted on too late

OverseerAi is built from first principles to solve this.

## Core Ideas

### 1. Agents Are Workers

Agents are role-bound workers, not free-form AI.

They:
- cannot mutate state directly
- cannot bypass the system
- can only act through commands

### 2. Commands Are the Only Language

All coordination happens via commands.

Examples:
- `DECISION_PROPOSE`
- `DECISION_APPROVE`
- `TASK_EXECUTE`
- `COMMAND_BLOCK`

Agents never call each other directly.

### 3. Human-in-the-Loop Is Native

Human approval is a first-class concept, not an afterthought.

- decisions must be explicitly approved
- no silent automation
- no hidden execution

### 4. Safety Is Enforced by Design

Policy and safety are enforced at the engine level.

- permission checks
- retry limits
- idempotent execution
- command blocking

## Included Agents

- **StrategistAgent**
  Analyzes context and proposes decisions.
  Cannot execute tasks.

- **HumanAgent**
  Provides human approval via CLI.
  Acts as the final authority.

- **OpsAgent**
  Executes approved tasks.
  Supports retry, failure handling, and idempotency.

- **GuardAgent**
  Enforces safety and policy rules.
  Blocks invalid or dangerous commands.

## External Agents (Contracted Workers)

OverseerAi supports external agents as contracted workers.

External agents:
- run outside the engine
- communicate via a controlled gateway
- operate under explicit contracts
- cannot execute tasks or approve decisions

This enables multi-vendor agent workforces without compromising governance.

## Protocol-First SDK

This repository includes a protocol-first SDK under:

`packages/sdk/`

The SDK:
- defines the public communication protocol
- locks request and response contracts
- is not a runtime or server
- exists to prevent premature coupling

External agents can be implemented later without changing the core engine.

## Project Structure

```text
arc/
  agents/        # Agent implementations
  core/          # Domain models
  bus/           # Command routing and permissions
  runtime/       # Engine runtime and infrastructure
  memory/        # In-memory state stores
  logs/          # Structured logging

packages/
  sdk/           # Protocol-first external agent SDK

tests/           # Automated tests (Vitest)
index.ts         # Public entrypoint
```

## Requirements

- Node.js 20+
- npm

## Setup

```bash
npm install
```

## Development Status

**Experimental**

This project prioritizes architecture correctness over features.
Breaking changes may occur before v1.0.0.

## Intended Audience

OverseerAi is built for:
- backend and systems engineers
- AI infrastructure builders
- teams exploring agent-based workflows

It is not intended for prompt-only or no-code users.

## License

MIT License

## Attribution

Built by **@remotesimple** (X)
