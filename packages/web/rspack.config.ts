import { resolve } from "path";
import { rspack } from "@rspack/core";

const img_regex: RegExp = /^\/?img\/.*$/;
const model_regex: RegExp = /^\/?models\/.*$/;
const data_regex: RegExp = /^\/?data\/.*$/;

export default {
  entry: {
    main: "./src/v3.js"
  },
  experiments: {
    css: true
  },
  externalsType: "asset",
  externals: [
    img_regex,
    model_regex,
    data_regex
  ],
  ignoreWarnings: [
    {
      module: /maplibre-gl/,
      message: /Critical dependency: the request of a dependency is an expression/,
    },
  ],
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: [/node_modules/],
        use: {
          loader: "builtin:swc-loader",
          options: {
            jsc: {
              parser: {
                decorators: true,
                syntax: "typescript"
              }
            }
          }
        }
      },
      {
        test: /\.css$/,
        use: [
          {
            loader: "builtin:lightningcss-loader",
            options: {
              targets: ">0.5%"
            }
          }
        ],
        type: "css/auto"
      }
    ]
  },
  performance: {
		maxAssetSize: 15000000,
		maxEntrypointSize: 15000000
	},
  plugins: [
		new rspack.HtmlRspackPlugin({
			template: "./src/index.html"
		}),
		new rspack.CopyRspackPlugin({
			patterns: [
				{ from: "src/data", to: "../../dist/public/data" },
        { from: "src/img", to: "../../dist/public/img" },
        { from: "src/models", to: "../../dist/public/models" },
        {
          from: '../../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs',
          to: '../../dist/public/maplibre-gl-worker.mjs',
        },
        {
          from: '../../node_modules/maplibre-gl/dist/maplibre-gl-shared.mjs',
          to: '../../dist/public/maplibre-gl-shared.mjs',
        },
			],
		})
  ],
  output: {
    path: resolve(process.cwd(), "../../dist/public")
  },
  resolve: {
    extensions: [".html", ".js", ".json", ".ts"]
  }
}
