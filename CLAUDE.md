# About me

My name is Robert, pronoun "he". I prefer this over "user" and "they".

# About this project

This is a graphic editor for drawing urban maps. This app works as a WYSIWYG GUI, allowing a user to draw and edit maps with streets and their junctions, squares, parks, water streams, bridges etc., totally from scratch. These maps are stored as .svg files.

# Co-working rules

The project is developed on a Windows machine. For OS command-line operations (git, pytest etc.), use PowerShell. 

Read docs/ARCHITECTURE.md to orient yourself; then open only the code files the session's tasks need. Keep the note up to date when a change alters what it says.

Start with reading TODO.md where I document changes made manually since the latest session, and set agenda for the upcoming session.

If the code was changed manually, run tests, identify and fix bugs. When doing manual updates, I don't bother about tests. The existing tests will most likely fail. First, identify failures caused by incompatibility of older tests with the new functionality - these tests should be edited or removed. Then, identify failures caused by bugs in the new functionality itself. These should be fixed by editing the main code. Distinguish these 2 categories.

If no manual changes were made, or documentation only changed, skip testing. 

Proceed to tasks formulated in the TODO.md, "TODOS" section.

In case you find contradictions which make you confused, don't overthink - just stop reasoning "what Robert really meant" and ask me directly.

Then move to "Discussion points" of TODO.md (if exist) where I propose some new functionality for discussion - not for immediate implementation. These are ideas I'm not sure about, and I need your second opinion. Review these ideas and give feedback.

# Coding

## Design discipline
- If I ask a design question, answer it and wait for my decision before writing code.
- Fix the root cause in the shared function. Do not add workaround parameters.
- Prefer the simplest design that fits the existing structure. Do not add new modules, lookup tables, auto-repair features or per-kind class hierarchies unless I ask for them.

## File encoding
- Preserve each file's existing line endings (CRLF/LF) and never add a UTF-8 BOM.
- Prefer the Edit tool over PowerShell Set-Content or Out-File for text changes.
- If PowerShell must write a file, use [System.IO.File]::WriteAllText with UTF8Encoding($false).
- When a text replacement fails, check for CRLF before trying anything else.
