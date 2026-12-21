"""VW icon for the Santana spawn item; Bedrock handles the held item normally."""
from PIL import Image, ImageDraw
import math

def build_badge(bp,rp,out):
    item="xiyi_santana:santana_badge"
    icon="santana_badge"
    surface="textures/items/xiyi_santana/"+icon
    out(bp,"items/santana_badge.json",{
        "format_version":"1.26.70","minecraft:item":{
            "description":{"identifier":item,"menu_category":{"category":"nature","group":"minecraft:itemGroup.name.mobEgg"}},
            "components":{
                "minecraft:display_name":{"value":"item."+item+".name"},
                "minecraft:icon":{"textures":{"default":icon}},
                "minecraft:max_stack_size":64,
                "minecraft:entity_placer":{"entity":"xiyi_santana:santana"}
            }
        }
    })
    out(rp,"textures/item_texture.json",{
        "resource_pack_name":"xiyi_santana","texture_name":"atlas.items",
        "texture_data":{icon:{"textures":surface}}
    })
    for lang,name in {"zh_CN":"生成大众·桑塔纳2000","en_US":"Spawn Volkswagen Santana 2000"}.items():
        with (rp/"texts"/(lang+".lang")).open("a",encoding="utf-8") as f:
            f.write("item."+item+".name="+name+"\n")

    def mask(n):
        px=lambda x:round(x*n/128)
        im=Image.new("L",(n,n))
        d=ImageDraw.Draw(im)
        d.ellipse(tuple(map(px,(7,7,120,120))),fill=255)
        d.ellipse(tuple(map(px,(14,14,113,113))),fill=0)
        # The V tip and W crown are separated by the original negative-space break.
        for line in [[(43,24),(64,62),(85,24)],
                     [(24,39),(46,99),(60,70),(68,70),(82,99),(104,39)]]:
            pts=[(px(x),px(y)) for x,y in line]
            w=max(2,px(8))
            d.line(pts,fill=255,width=w,joint="curve")
            for x,y in pts:
                h=w//2
                d.ellipse((x-h,y-h,x+h,y+h),fill=255)
        return im

    n=512
    mark=mask(n)
    pic=Image.new("RGBA",(n,n))
    for y in range(n):
        for x in range(n):
            r=math.hypot(x+0.5-n/2,y+0.5-n/2)/(n/2)
            if r>.916:continue
            k=1-y/n
            if mark.getpixel((x,y)):
                t=int(170+62*k+18*math.sin(2*math.pi*k))
                pic.putpixel((x,y),(min(t,255),min(t+6,255),min(t+13,255),255))
            else:
                pic.putpixel((x,y),(int(10+15*k),int(18+26*k),int(28+42*k),255))
    tex=rp/(surface+".png")
    tex.parent.mkdir(parents=True,exist_ok=True)
    pic.resize((128,128),Image.Resampling.LANCZOS).save(tex)
