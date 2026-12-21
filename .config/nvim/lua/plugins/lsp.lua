local icons = require("assets").icons

return {
  {
    "neovim/nvim-lspconfig",
    event = { "BufReadPre", "BufNewFile" },
    -- blink sets the completion capabilities the servers start with. Mason
    -- isn't needed: init.lua puts its bin dir on PATH.
    dependencies = {
      "saghen/blink.cmp",
      "b0o/schemastore.nvim",
    },
    ---@class UserLspOpts
    opts = {
      inlay_hints = { enabled = true, exclude = {} },
      codelens = { enabled = true },
      -- extra keys: `enabled = false` skips a server; `filetypes_include` extends its default filetypes
      ---@type table<string, vim.lsp.Config|{enabled?: boolean, filetypes_include?: string[]}>
      servers = {},
    },
    config = function(_, opts)
      vim.diagnostic.config({
        virtual_text = { prefix = "●", source = "if_many", spacing = 2 },
        signs = {
          text = {
            [vim.diagnostic.severity.ERROR] = icons.error,
            [vim.diagnostic.severity.WARN] = icons.warning,
            [vim.diagnostic.severity.HINT] = icons.hint,
            [vim.diagnostic.severity.INFO] = icons.info,
          },
        },
        underline = true,
        update_in_insert = false,
        severity_sort = true,
        float = { border = "rounded", source = true },
      })

      vim.lsp.config("*", {
        capabilities = require("blink.cmp").get_lsp_capabilities(),
      })

      -- Nvim doesn't advertise didChangeWatchedFiles on Linux, but honours a
      -- server's registration anyway. Without inotifywait the fallback walks the
      -- whole root on the main thread: in a repo with .worktrees/ that froze the
      -- editor for ~50s per registration. Drop registrations the client never
      -- offered to accept (servers lspconfig opts in, like tailwindcss, are
      -- turned off in their own config).
      local register = vim.lsp.handlers["client/registerCapability"]
      vim.lsp.handlers["client/registerCapability"] = function(err, params, ctx)
        local client = vim.lsp.get_client_by_id(ctx.client_id)
        local offered = client
          and vim.tbl_get(client.capabilities, "workspace", "didChangeWatchedFiles", "dynamicRegistration")
        if params and params.registrations and not offered then
          params.registrations = vim.tbl_filter(function(reg)
            return reg.method ~= "workspace/didChangeWatchedFiles"
          end, params.registrations)
        end
        return register(err, params, ctx)
      end

      local names = {}
      for name, server in pairs(opts.servers) do
        if server.enabled ~= false then
          local config = vim.deepcopy(server)
          config.enabled = nil
          if config.filetypes_include then
            local defaults = (vim.lsp.config[name] or {}).filetypes or {}
            config.filetypes = vim.list_extend(vim.deepcopy(defaults), config.filetypes_include)
            config.filetypes_include = nil
          end
          if next(config) then
            vim.lsp.config(name, config)
          end
          names[#names + 1] = name
        end
      end
      table.sort(names)

      -- a server whose binary is missing would spawn-and-fail on every matching buffer
      local function available(name)
        local cmd = (vim.lsp.config[name] or {}).cmd
        if type(cmd) == "function" then
          return true -- resolved at start time
        end
        return type(cmd) == "table" and cmd[1] ~= nil and vim.fn.executable(cmd[1]) == 1
      end

      local lsp_enable = require("util.lsp_enable")
      local enabled = lsp_enable.enabled
      local function enable_available()
        local ready = {}
        for _, name in ipairs(names) do
          if not enabled[name] and available(name) then
            ready[#ready + 1] = name
          end
        end
        lsp_enable.enable(ready)
      end
      enable_available()

      -- Mason installs run async on first start: enable servers as their binaries appear
      -- (the mason spec below relays its install events as User MasonPackageInstalled)
      vim.api.nvim_create_autocmd("User", {
        group = vim.api.nvim_create_augroup("user_lsp_mason", { clear = true }),
        pattern = "MasonPackageInstalled",
        callback = enable_available,
      })

      vim.api.nvim_create_user_command("LspMissing", function()
        local missing = vim.tbl_filter(function(name)
          return not enabled[name]
        end, names)
        vim.notify(
          #missing == 0 and "All configured servers are enabled"
            or ("Not enabled (command not found):\n  " .. table.concat(missing, "\n  ")),
          vim.log.levels.INFO,
          { title = "LSP" }
        )
      end, { desc = "List configured LSP servers whose command is missing" })

      vim.api.nvim_create_autocmd("LspAttach", {
        group = vim.api.nvim_create_augroup("user_lsp_attach", { clear = true }),
        callback = function(args)
          local client = vim.lsp.get_client_by_id(args.data.client_id)
          if not client then
            return
          end
          local buf = args.buf
          if
            opts.inlay_hints.enabled
            and client:supports_method("textDocument/inlayHint", buf)
            and vim.bo[buf].buftype == ""
            and not vim.tbl_contains(opts.inlay_hints.exclude, vim.bo[buf].filetype)
          then
            vim.lsp.inlay_hint.enable(true, { bufnr = buf })
          end
        end,
      })
      if opts.codelens.enabled then
        vim.lsp.codelens.enable(true)
      end
    end,
  },
  {
    "mason-org/mason.nvim",
    -- after the first file is on screen: setup and the registry refresh cost ~7ms
    event = "VeryLazy",
    cmd = { "Mason", "MasonInstall", "MasonUninstall", "MasonUninstallAll", "MasonUpdate", "MasonLog" },
    build = not vim.g.dots_provision and ":MasonUpdate" or nil,
    opts_extend = { "ensure_installed" },
    opts = {
      PATH = "skip", -- init.lua already prepends mason/bin
      ui = {
        border = "rounded",
        icons = { package_installed = "✓", package_pending = "➜", package_uninstalled = "✗" },
      },
      ensure_installed = { "shfmt", "shellcheck", "tree-sitter-cli" },
    },
    config = function(_, opts)
      require("mason").setup(opts)
      if vim.g.dots_provision then
        return
      end
      local registry = require("mason-registry")
      registry:on(
        "package:install:success",
        vim.schedule_wrap(function()
          vim.api.nvim_exec_autocmds("User", { pattern = "MasonPackageInstalled", modeline = false })
        end)
      )
      registry.refresh(function()
        for _, name in ipairs(opts.ensure_installed) do
          local ok, pkg = pcall(registry.get_package, name)
          if not ok then
            vim.notify("Mason: unknown package " .. name, vim.log.levels.WARN)
          elseif not pkg:is_installed() and not pkg:is_installing() then
            pkg:install()
          end
        end
      end)
    end,
  },
  { "b0o/schemastore.nvim", lazy = true },
  {
    "L3MON4D3/LuaSnip",
    version = "v2.*",
    lazy = true,
    dependencies = { "rafamadriz/friendly-snippets" },
    config = function()
      require("luasnip").setup({ enable_autosnippets = true })
      require("luasnip.loaders.from_vscode").lazy_load()
      require("luasnip.loaders.from_vscode").lazy_load({
        paths = { vim.fn.stdpath("config") .. "/snippets" },
      })
    end,
    keys = {
      {
        "<C-E>",
        function()
          if require("luasnip").choice_active() then
            require("luasnip").change_choice(1)
          end
        end,
        mode = { "i", "s" },
        silent = true,
        desc = "LuaSnip: Next choice",
      },
    },
  },
  {
    "folke/trouble.nvim",
    cmd = "Trouble",
    opts = {
      modes = {
        lsp = { win = { position = "right" } },
      },
    },
    keys = {
      { "<leader>xx", "<cmd>Trouble diagnostics toggle<cr>", desc = "Trouble: Diagnostics" },
      { "<leader>xX", "<cmd>Trouble diagnostics toggle filter.buf=0<cr>", desc = "Trouble: Buffer diagnostics" },
      { "<leader>cS", "<cmd>Trouble lsp toggle<cr>", desc = "Trouble: LSP references/definitions" },
      { "<leader>xL", "<cmd>Trouble loclist toggle<cr>", desc = "Trouble: Location list" },
      { "<leader>xQ", "<cmd>Trouble qflist toggle<cr>", desc = "Trouble: Quickfix list" },
    },
    palette = {
      { desc = "Trouble: Document symbols", cmd = "<cmd>Trouble symbols toggle<cr>" },
    },
  },
}
