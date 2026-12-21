import json
from pathlib import Path
from PIL import Image, ImageDraw
from copy import deepcopy

def build_overlay(rp: Path, isolated=False):
 ui=rp/"ui"
 ui.mkdir(exist_ok=True)
 icons=rp/"textures"/"ui"/"santana"
 icons.mkdir(parents=True,exist_ok=True)
 for name,points in (("collapse",[(4,10),(8,6),(12,10)]),("expand",[(4,6),(8,10),(12,6)])):
  img=Image.new("RGBA",(16,16))
  ImageDraw.Draw(img).line(points,fill=(255,255,255,255),width=2)
  img.save(icons/(name+".png"))
 action={
  "size":["100%",21],"layer":1,"prevent_touch_input":True,
  "$pressed_button_name":"button.form_button_click","$button_text":"#form_button_text",
  "$button_text_binding_type":"collection","$button_text_grid_collection_name":"form_buttons",
  "$button_text_max_size":["100% - 8px",16],
  "bindings":[{"binding_type":"collection_details","binding_collection_name":"form_buttons"}]
 }
 details={"binding_type":"collection_details","binding_collection_name":"form_buttons"}
 def bound_texture(prop="#santana_icon"):
  return {"binding_name":"#form_button_texture","binding_name_override":prop,
          "binding_type":"collection","binding_collection_name":"form_buttons"}
 def icon_visibility(enabled,prop="#santana_icon"):
  return {"binding_type":"view","source_property_name":("(not ("+prop+" = ''))" if enabled else "("+prop+" = '')"),
          "target_property_name":"#visible"}
 plain=deepcopy(action)
 plain["anchor_from"]=plain["anchor_to"]="top_left"
 plain["bindings"]=[details,bound_texture(),icon_visibility(False)]
 compact=deepcopy(action)
 compact.update({"size":[23,21],"anchor_from":"top_left","anchor_to":"top_left","$button_text":"",
                 "bindings":[details,bound_texture(),icon_visibility(True)]})
 compact.pop("$button_text_binding_type",None)
 compact.pop("$button_text_grid_collection_name",None)
 icon={"type":"image","size":[15,15],"offset":[4,3],"layer":3,"anchor_from":"top_left","anchor_to":"top_left",
       "bindings":[bound_texture("#texture"),icon_visibility(True,"#texture"),
                   {"binding_name":"#form_button_texture_file_system","binding_name_override":"#texture_file_system",
                    "binding_type":"collection","binding_collection_name":"form_buttons"}]}
 form={
  "namespace":"server_form",
  "third_party_server_screen@common.base_screen":{
   "$screen_content":"server_form.main_screen_content",
   "is_showing_menu":False,"absorbs_input":False,"force_render_below":True,
   "render_game_behind":True,"render_only_when_topmost":True,"close_on_hurt":False,
   "$screen_animations":[],"$background_animations":[],
   "button_mappings":[{"from_button_id":"button.menu_cancel","to_button_id":"button.menu_exit","mapping_type":"global"}]},
  "main_screen_content":{
   "type":"panel","size":["100%","100%"],"controls":[
    {"server_form_factory":{"type":"factory","control_ids":{"long_form":"@server_form.long_form","custom_form":"@server_form.custom_form"}}}]},
  "long_form":{
   "type":"panel","anchor_from":"top_left","anchor_to":"top_left","offset":[12,34],
   "size":[102,129],"controls":[{"buttons@server_form.santana_qa_buttons":{}}]},
  "santana_qa_buttons":{
   "type":"stack_panel","size":["100%","100%c"],"orientation":"vertical",
   "factory":{"name":"buttons","control_ids":{"button":"server_form.santana_qa_button"}},
   "collection_name":"form_buttons",
   "bindings":[{"binding_name":"#form_button_contents","binding_name_override":"#collection_length"}]},
  "santana_qa_button":{
   "type":"panel","size":["100%",25],"controls":[{"action@common_buttons.light_text_button":plain},
               {"collapse@common_buttons.light_text_button":compact},{"collapse_symbol":icon}]},
 }
 if isolated:
  filename="server_form.json"
 else:
  # Reuse the client's original form definitions for any non-Santana title.
  # Only the namespaced long form gets the touch controls shown in the HUD.
  filename="xiyi_santana_controls.json"
  root=form["third_party_server_screen@common.base_screen"]
  root["$screen_content"]="server_form.xiyi_santana_screen"
  screen=form.pop("main_screen_content")
  factory=screen["controls"][0]["server_form_factory"]
  factory["control_ids"]["long_form"]="@server_form.xiyi_santana_route"
  form["xiyi_santana_screen"]=screen
  form["xiyi_santana_overlay"]=form.pop("long_form")
  def title_gate(ours):
   predicate="(#xiyi_title = 'xiyi_santana:touch_controls')"
   if not ours:predicate="(not "+predicate+")"
   return [{"binding_name":"#title_text","binding_name_override":"#xiyi_title"},
           {"binding_type":"view","source_property_name":predicate,"target_property_name":"#visible"}]
  form["xiyi_santana_route"]={"type":"panel","size":["100%","100%"],"controls":[
   {"ordinary_action_form@server_form.long_form":{"bindings":title_gate(False),"absorbs_input":True}},
   {"santana_touch_controls@server_form.xiyi_santana_overlay":{"bindings":title_gate(True)}}]}
 (ui/filename).write_text(json.dumps(form,ensure_ascii=False,indent=2),encoding="utf8")
 (ui/"_ui_defs.json").write_text(json.dumps({"ui_defs":["ui/"+filename]}),encoding="utf8")
