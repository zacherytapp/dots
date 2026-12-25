# Orca appends standalone groups. Never drop a mixed group or replace authored
# hooks with a cached copy when checking out a newer shared configuration.
def orca:
  (.hooks | length == 1) and
  (.hooks[0].command // "" | contains("/.orca/agent-hooks/claude-hook.sh"));

def groups(keep):
  with_entries(.value |= map(select(keep))) | with_entries(select(.value != []));

def split_settings:
  if $path == ".claude/settings.json" then
    {
      shared: (del(.autoMode, .remoteControlAtStartup)
        | if .hooks then .hooks |= groups(orca | not) else . end),
      private: (with_entries(select(.key == "autoMode" or .key == "remoteControlAtStartup"))
        + ((.hooks // {} | groups(orca)) | if length > 0 then {hooks: .} else {} end))
    }
  elif $path == ".pi/agent/settings.json" then
    {shared: ({packages, skills, defaultModel, defaultThinkingLevel} | with_entries(select(.value != null))),
     private: del(.packages, .skills, .defaultModel, .defaultThinkingLevel)}
  else {shared: ., private: {}} end;

def restore($saved):
  if $path == ".pi/agent/settings.json" then $saved + .
  elif $path == ".claude/settings.json" and $saved.hooks then
    . + ($saved | del(.hooks))
    | reduce ($saved.hooks | to_entries[]) as $event (.;
        .hooks[$event.key] = (((.hooks[$event.key] // []) | map(select(orca | not))) + $event.value))
  else . + $saved end;
