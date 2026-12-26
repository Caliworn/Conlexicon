import { createApp } from "vue";
import App from "./App.vue";
import { application, createApplication } from "./application.ts";

const workspace = createApplication();
const app = createApp(App);
app.provide(application, workspace);
app.onUnmount(workspace.dispose);
app.mount("#conlexicon");
workspace.connect();
void workspace.start();
